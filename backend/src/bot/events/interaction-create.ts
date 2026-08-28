import { Events, MessageFlags } from 'discord.js';
import type { Client } from 'discord.js';
import { logger } from '../../shared/logger.js';
import {
    parseFeedbackCustomId,
    recordFeedback,
} from '../../ai/services/feedback-service.js';
import { commandMap } from '../commands/index.js';

const log = logger.child({ component: 'interaction' });

export function registerInteractionCreate(client: Client): void {
    client.on(Events.InteractionCreate, (interaction) => {
        /**
         * autocomplete มาเป็น interaction คนละชนิดกับการกดส่งคำสั่ง
         *
         * ต้องตอบภายใน 3 วินาทีและ **defer ไม่ได้** จึงห้ามทำงานหนักในนี้
         * ล้มแล้วปล่อยเงียบ — ผู้ใช้เห็นแค่ตัวเลือกว่าง ยังพิมพ์ค่าเองได้
         */
        if (interaction.isAutocomplete()) {
            const target = commandMap.get(interaction.commandName);
            const guildId = interaction.guildId;

            if (!target?.autocomplete || !guildId) return;

            void target.autocomplete({ client, interaction, guildId }).catch((error: unknown) => {
                log.warn({ err: error, commandName: interaction.commandName }, 'autocomplete failed');
            });
            return;
        }

        /**
         * ปุ่ม feedback ของคำตอบ AI (FR-AI-13)
         *
         * ต้องมาก่อนด่าน `isChatInputCommand()` เพราะ interaction ของปุ่มเป็นคนละ
         * ชนิด และเป็นชนิดเดียวที่ระบบนี้รับ — ปุ่มอื่นที่ไม่รู้จักถูกปล่อยผ่านไป
         * เงียบ ๆ ด้วย `parseFeedbackCustomId()` ที่คืน null
         */
        if (interaction.isButton()) {
            const parsed = parseFeedbackCustomId(interaction.customId);
            const guildId = interaction.guildId;

            if (!parsed || !guildId) return;

            void (async () => {
                const outcome = await recordFeedback({
                    requestLogId: parsed.requestLogId,
                    guildId,
                    /**
                     * คนที่กด ไม่ใช่ค่าจาก customId
                     *
                     * customId เดินทางผ่าน client จึงแก้ได้ ส่วน `interaction.user.id`
                     * มาจาก Discord โดยตรง — ที่นี่เป็นจุดเดียวที่ตัดสินว่าใครให้ feedback
                     */
                    actorUserId: interaction.user.id,
                    helpful: parsed.helpful,
                });

                const message =
                    outcome === 'FAILED'
                        ? 'บันทึกความเห็นไม่สำเร็จ ลองอีกครั้งภายหลัง'
                        : outcome === 'NOT_FOUND'
                            ? 'ไม่พบคำตอบที่ความเห็นนี้อ้างถึงแล้ว'
                            : parsed.helpful
                                ? 'ขอบคุณครับ บันทึกว่าคำตอบนี้มีประโยชน์แล้ว'
                                : 'ขอบคุณครับ บันทึกว่าคำตอบนี้ไม่ถูกต้องแล้ว ผู้ดูแลจะเห็นในหน้า Prompt History';

                await interaction.reply({ content: message, flags: MessageFlags.Ephemeral });
            })().catch((error: unknown) => {
                log.warn({ err: error, customId: interaction.customId }, 'feedback button failed');
            });

            return;
        }

        if (!interaction.isChatInputCommand()) return;

        const command = commandMap.get(interaction.commandName);
        if (!command) {
            log.warn({ commandName: interaction.commandName }, 'unknown command');
            return;
        }

        // ทุกคำสั่งต้องมี guild — DM ถูกปิดที่ระดับ command definition แล้ว
        const guildId = interaction.guildId;
        if (!guildId) {
            void interaction.reply({
                content: 'คำสั่งนี้ใช้ได้เฉพาะใน server',
                flags: MessageFlags.Ephemeral,
            });
            return;
        }

        void command
            .handler({ client, interaction, guildId })
            .catch(async (error: unknown) => {
                log.error({ err: error, commandName: interaction.commandName }, 'command handler failed');

                // ตอบให้ผู้ใช้รู้ว่าล้มเหลว ไม่ปล่อยให้ค้างเป็น "thinking" ตลอดไป
                const content = 'เกิดข้อผิดพลาดในการทำคำสั่งนี้ ผู้ดูแลระบบตรวจสอบได้จาก log';
                try {
                    if (interaction.deferred || interaction.replied) {
                        await interaction.editReply({ content });
                    } else {
                        await interaction.reply({ content, flags: MessageFlags.Ephemeral });
                    }
                } catch (replyError) {
                    log.error({ err: replyError }, 'failed to report command error to user');
                }
            });
    });
}
