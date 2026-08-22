import { Events, MessageFlags } from 'discord.js';
import type { Client } from 'discord.js';
import { logger } from '../../shared/logger.js';
import { commandMap } from '../commands/index.js';

const log = logger.child({ component: 'interaction' });

export function registerInteractionCreate(client: Client): void {
  client.on(Events.InteractionCreate, (interaction) => {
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
