import { ChannelType, MessageFlags, SlashCommandBuilder } from 'discord.js';
import type { GuildMember } from 'discord.js';
import { askAi, askWeb } from '../../ai/services/ask-service.js';
import { explainLock } from '../../ai/services/explain-service.js';
import { buildFeedbackRow } from '../../ai/services/feedback-service.js';
import { effectiveModels } from '../../ai/config.js';
import { getGuildSettings } from '../../modules/settings/guild-settings-service.js';
import { isModerator } from './helpers.js';
import type { CommandDefinition } from './types.js';

/**
 * Phase 5/6 — `/ai` ถามข้อมูลของ server ด้วยภาษาธรรมชาติ (FR-AI-08)
 *
 * ## ตอบแบบ ephemeral เสมอ
 *
 * คำตอบอาจมีข้อมูลการลงโทษของสมาชิกคนอื่น ถ้าตอบสาธารณะใน channel ที่สมาชิก
 * ทั่วไปอ่านได้ จะขัด Gate ของ Phase 4 ที่ระบุว่าสมาชิกเห็นเฉพาะข้อมูลของตนเอง
 *
 * ## ใช้ได้ทุกห้อง
 *
 * เดิมจำกัดให้ถามได้ห้องเดียวตาม `aiPromptChannelId` แต่ข้อจำกัดนั้นไม่ได้กันอะไร
 * เลยเพราะคำตอบเป็น ephemeral — คนอื่นไม่เห็นทั้งคำตอบและบรรทัด "used /ai"
 * เหลือแค่ความยุ่งยากให้ผู้ดูแลต้องเลือกห้องก่อนจึงใช้งานได้
 */

const MAX_DISCORD_MESSAGE = 1900;

/**
 * DEC-AI-02 — ใครใช้ AI ได้
 *
 * `aiAllowedRoleIds` ว่าง = เฉพาะผู้ที่มี Manage Server ขึ้นไป ถ้ามีรายการ role
 * ให้ใช้ role นั้นเป็นเกณฑ์ แต่ผู้ที่มี Manage Server ยังใช้ได้อยู่เสมอ
 * เพราะเป็นคนที่ตั้งค่านี้เองและต้องทดสอบได้
 */
function canUseAi(interaction: { member: unknown }, allowedRoleIds: string[]): boolean {
    const member = interaction.member as GuildMember | null;

    if (allowedRoleIds.length === 0) return false;
    if (!member || !('roles' in member)) return false;

    return allowedRoleIds.some((roleId) => member.roles.cache.has(roleId));
}

/**
 * เรนเดอร์คำตอบโหมดเว็บ
 *
 * `fellBack` = ผู้ใช้ไม่ได้ขอค้นเว็บ แต่ข้อมูลใน DB ตอบไม่ได้ ระบบจึงค้นต่อให้
 * ต้องบอกให้เห็น ไม่ใช่แอบทำ เพราะคำถามถูกส่งออกไปยัง search provider จริง
 *
 * ## ทำไมต้องบอกว่าหลักฐานมาจากไหน
 *
 * ข้อมูลจากเว็บกับข้อมูลจากฐานข้อมูลตรวจย้อนได้ไม่เท่ากัน ผู้ดูแลต้องเห็น
 * ความต่างนี้ก่อนจะเอาคำตอบไปใช้ตัดสินใจ
 */
function renderWebAnswer(
    web: Extract<Awaited<ReturnType<typeof askWeb>>, { ok: true }>,
    fellBack: boolean,
): string {
    const header = fellBack
        ? '\ud83c\udf10 **ข้อมูลใน server ตอบไม่ได้ จึงค้นเว็บเพิ่มให้**'
        : web.citedRecordIds.length > 0
            ? '\ud83c\udf10 **ใช้ทั้งข้อมูลจากเว็บและข้อมูลของ server นี้**'
            : '\ud83c\udf10 **คำตอบจากข้อมูลบนเว็บ** — ไม่ได้อ้างข้อมูลของ server นี้';

    const lines = [header, '', web.answer];

    if (!web.confident) {
        lines.push('', '\u26a0\ufe0f ข้อมูลไม่พอจะยืนยันคำตอบนี้');
    }

    if (web.sources.length > 0) {
        lines.push('', '**แหล่งที่มา**');
        for (const source of web.sources) {
            lines.push(`\u2022 [${source.title.slice(0, 70)}](<${source.url}>)`);
        }
    }

    if (web.limitations) {
        lines.push(`-# ข้อจำกัด: ${web.limitations}`);
    }

    lines.push(
        `-# ${web.model} \u00b7 ${web.latencyMs} ms \u00b7 ค้นมา ${web.retrieved} แหล่ง` +
            ` \u00b7 อ้าง ${web.sources.length} เว็บ / ${web.citedRecordIds.length} รายการใน DB`,
    );

    return lines.join('\n').slice(0, MAX_DISCORD_MESSAGE);
}

export const aiCommand: CommandDefinition = {
    name: 'ai',
    category: 'AI',
    access: 'AI_ROLE',
    usage: [
        '/ai question:ตอนนี้ใครถูกระงับอยู่บ้าง',
        '/ai question:ห้องไหนมีคนถูกระงับบ่อยที่สุดสัปดาห์นี้',
        '/ai question:yt-dlp คืออะไร web:True',
    ],
    notes:
        'ตอบเฉพาะผู้ถามเห็น เพราะคำตอบมีข้อมูลการลงโทษของสมาชิกคนอื่น · ช่อง model เลือกได้เฉพาะที่ผู้ดูแลติ๊กอนุญาตไว้ในหน้า AI · AI อ่านข้อมูลได้เท่านั้น สั่งระงับหรือปลดระงับไม่ได้ (AC-AI-01)',
    data: new SlashCommandBuilder()
        .setName('ai')
        .setDescription('ถาม AI เกี่ยวกับข้อมูล voice ของ server นี้ (ตอบเฉพาะคุณเห็น)')
        .setDMPermission(false)
        .addStringOption((option) =>
            option
                .setName('question')
                .setDescription('พิมพ์คำถามได้อิสระ เช่น "ตอนนี้ใครถูกระงับอยู่บ้าง"')
                .setRequired(true)
                .setMaxLength(500),
        )
        .addStringOption((option) =>
            option
                .setName('model')
                .setDescription('เลือก model (ไม่ระบุ = ค่าเริ่มต้นที่ผู้ดูแลตั้งไว้)')
                .setAutocomplete(true),
        )
        .addBooleanOption((option) =>
            option
                .setName('web')
                .setDescription('บังคับค้นเว็บ (ปกติ AI ตัดสินใจเองว่าต้องค้นไหม)'),
        )
        .toJSON(),

    /**
     * ตัวเลือก model มาจาก `aiAllowedModels` ของ guild นั้น จึงใช้ autocomplete
     * ไม่ใช่ `addChoices()` — choices เป็นค่าคงที่ตอน register แต่ `registerCommands`
     * ลงทะเบียนชุดเดียวให้ทุก guild จะใส่ค่าเฉพาะ guild ไว้ล่วงหน้าไม่ได้
     */
    autocomplete: async ({ interaction, guildId }) => {
        const settings = await getGuildSettings(guildId);
        const typed = interaction.options.getFocused().toLowerCase();

        const choices = effectiveModels(settings)
            .filter((model) => model.toLowerCase().includes(typed))
            .slice(0, 25)
            .map((model) => ({ name: model, value: model }));

        await interaction.respond(choices);
    },

    handler: async ({ interaction, guildId }) => {
        const settings = await getGuildSettings(guildId);

        if (!isModerator(interaction) && !canUseAi(interaction, settings.aiAllowedRoleIds)) {
            await interaction.reply({
                content:
                    settings.aiAllowedRoleIds.length === 0
                        ? 'คำสั่งนี้ใช้ได้เฉพาะผู้ที่มีสิทธิ์ Manage Server'
                        : 'คุณไม่มี role ที่ผู้ดูแลอนุญาตให้ใช้ AI',
                flags: MessageFlags.Ephemeral,
            });
            return;
        }

        // Discord ให้เวลาตอบ 3 วินาที แต่การเรียก AI ใช้เวลามากกว่านั้น
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const question = interaction.options.getString('question', true);
        const requestedModel = interaction.options.getString('model');

        /**
         * ทั้งสองโหมดต้องใช้ชื่อห้องและ role
         *
         * โหมดเว็บก็ป้อนข้อมูลของ server ไปด้วย เพื่อตอบคำถามที่ต้องใช้ทั้งสองแหล่ง
         * ในครั้งเดียว ต่างจากรุ่นแรกที่โหมดเว็บมองข้อมูล server ไม่เห็นเลย
         */
        const guild = interaction.guild;
        const channelNames = new Map<string, string>();
        const roleNames = new Map<string, string>();

        if (guild) {
            for (const [id, channel] of guild.channels.cache) channelNames.set(id, channel.name);
            for (const [id, role] of guild.roles.cache) roleNames.set(id, role.name);
        }

        if (interaction.options.getBoolean('web') === true) {
            const web = await askWeb({
                guildId,
                actorUserId: interaction.user.id,
                question,
                requestedModel,
                channelNames,
                roleNames,
                includeServerFacts: true,
            });

            if (!web.ok) {
                const lines = [`\u26a0\ufe0f ${web.reason}`];
                if (web.blockers?.length) {
                    lines.push('', ...web.blockers.map((blocker) => `\u2022 ${blocker}`));
                }
                await interaction.editReply({ content: lines.join('\n').slice(0, MAX_DISCORD_MESSAGE) });
                return;
            }

            await interaction.editReply({
                content: renderWebAnswer(web, false),
                components: web.requestLogId ? [buildFeedbackRow(web.requestLogId)] : [],
            });
            return;
        }

        const result = await askAi({
            guildId,
            actorUserId: interaction.user.id,
            question,
            requestedModel,
            channelNames,
            roleNames,
        });

        if (!result.ok) {
            const lines = [`⚠️ ${result.reason}`];
            if (result.blockers?.length) {
                lines.push('', ...result.blockers.map((blocker) => `• ${blocker}`));
            }
            await interaction.editReply({ content: lines.join('\n').slice(0, MAX_DISCORD_MESSAGE) });
            return;
        }

        /**
         * ค้นเว็บต่อเมื่อ **โมเดลบอกเองว่าต้องค้น** ไม่ใช่เมื่อมันไม่มั่นใจ
         *
         * เดิมเงื่อนไขคือ `!result.confident` ซึ่งผิดทางสองอย่าง:
         *
         * 1. คำถามเกี่ยวกับ server ที่ฐานข้อมูลไม่มีคำตอบ ก็จะถูกส่งออกไปหา
         *    search provider ทั้งที่เว็บไม่มีทางรู้ข้อมูลภายในของ server นี้ —
         *    เสียโควตาเปล่าและส่งข้อความของผู้ใช้ออกนอกระบบโดยไม่จำเป็น
         *    ซึ่งขัดกับ data minimization ใน NFR-AI-08
         * 2. คำถามทั่วไปที่โมเดลตอบเองได้ ไม่ต้องค้นเลย
         *
         * `needsWeb` มาจากโมเดลที่เห็นทั้งคำถามและ facts แล้ว จึงแยกได้ว่า
         * "ไม่รู้เพราะข้อมูลไม่อยู่ในระบบ" ต่างจาก "ไม่รู้เพราะต้องดูข้อมูลปัจจุบัน"
         *
         * `aiWebFallback` ยังเป็นด่านของผู้ดูแลอยู่ เพราะการค้นเว็บส่งคำถามออกไป
         * ยังปลายทางเพิ่มที่ §11 กำหนดให้ผู้ดูแลต้องรู้ตัว
         */
        if (result.needsWeb && settings.aiWebFallback) {
            const web = await askWeb({
                guildId,
                actorUserId: interaction.user.id,
                question,
                requestedModel,
                channelNames,
                roleNames,
                includeServerFacts: true,
                // โมเดลเสนอคำค้นที่แคบกว่าคำถามเต็มประโยคมาให้
                searchQuery: result.webQuery,
            });

            if (web.ok && web.confident) {
                await interaction.editReply({
                    content: renderWebAnswer(web, true),
                    components: web.requestLogId ? [buildFeedbackRow(web.requestLogId)] : [],
                });
                return;
            }
        }

        const lines = [result.answer];

        // FR-AI-11 — ต้องเห็นชัดว่าคำตอบนี้ข้อมูลไม่พอ ไม่ใช่กลบไว้
        if (!result.confident) {
            lines.push('', '⚠️ ข้อมูลไม่พอจะยืนยันคำตอบนี้');
        }

        /**
         * โมเดลขอค้นเว็บแต่ค้นไม่ได้ — ต้องบอก ไม่ใช่แสดงคำตอบชั่วคราวเฉย ๆ
         *
         * ผู้ใช้ต้องรู้ว่าคำตอบนี้ยังไม่ได้ตรวจกับแหล่งภายนอก และรู้ว่าเปิดได้ที่ไหน
         */
        if (result.needsWeb && !settings.aiWebFallback) {
            lines.push(
                '',
                '🔎 คำถามนี้ควรค้นข้อมูลปัจจุบันประกอบ แต่โหมดค้นเว็บปิดอยู่ — ' +
                    'ใช้ `/ai web:true` หรือเปิดในหน้า AI ของ Dashboard',
            );
        }

        if (result.limitations) {
            lines.push(`-# ข้อจำกัด: ${result.limitations}`);
        }

        lines.push(
            `-# ${result.model} · ${result.latencyMs} ms · อ้างอิง ${result.citedRecordIds.length} รายการ`,
        );

        await interaction.editReply({
            content: lines.join('\n').slice(0, MAX_DISCORD_MESSAGE),
            // FR-AI-13 — ปุ่มติดมากับคำตอบ เพราะ feedback ที่ต้องพิมพ์คำสั่งใหม่ไม่มีใครส่ง
            components: result.requestLogId ? [buildFeedbackRow(result.requestLogId)] : [],
        });
    },
};

/**
 * FR-AI ระยะที่ 5 ข้อ 7 — Explain Lock
 *
 * ## ทำไมสมาชิกทั่วไปใช้ได้ ต่างจาก `/ai`
 *
 * `/ai` ป้อนข้อมูลของทั้ง server ให้โมเดล คำตอบจึงมีเรื่องของสมาชิกคนอื่นได้
 * จึงจำกัดด้วย `aiAllowedRoleIds` ส่วนคำสั่งนี้ป้อนเฉพาะหลักฐานของการระงับ
 * **ครั้งเดียว** ของคนเดียว — ถามเรื่องของตัวเองจึงไม่เปิดเผยอะไรที่เจ้าตัว
 * ไม่มีสิทธิ์เห็นอยู่แล้ว (`/status` กับ `/my-voice-history` ก็ให้ข้อมูลชุดนี้)
 *
 * การถามเรื่องของ **คนอื่น** ต้องเป็นผู้ดูแลเท่านั้น ซึ่งเป็นเส้นเดียวกับที่
 * `/voice-status` ใช้อยู่
 */
const whyCommand: CommandDefinition = {
    name: 'why',
    category: 'AI',
    access: 'EVERYONE',
    usage: [
        '/why',
        '/why user:@สมาชิก',
        '/why channel:#ห้องประชุม',
    ],
    notes:
        'ไม่ระบุ user = ของตัวเอง · ระบุคนอื่นได้เฉพาะผู้ที่มีสิทธิ์ Manage Server · อธิบายจากหลักฐานจริงที่บันทึกไว้ ไม่ได้เดา',
    data: new SlashCommandBuilder()
        .setName('why')
        .setDescription('ให้ AI อธิบายว่าทำไมถึงถูกระงับ โดยอ้างจากหลักฐานจริง')
        .setDMPermission(false)
        .addUserOption((option) =>
            option
                .setName('user')
                .setDescription('ไม่ระบุ = ของคุณเอง (ระบุคนอื่นได้เฉพาะผู้ดูแล)'),
        )
        .addChannelOption((option) =>
            option
                .setName('channel')
                .setDescription('ไม่ระบุ = การระงับครั้งล่าสุดไม่ว่าห้องไหน')
                .addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice),
        )
        .toJSON(),

    handler: async ({ interaction, guildId }) => {
        const target = interaction.options.getUser('user');
        const askingAboutSomeoneElse = target !== null && target.id !== interaction.user.id;

        if (askingAboutSomeoneElse && !isModerator(interaction)) {
            await interaction.reply({
                content: 'ดูเหตุผลการระงับของคนอื่นได้เฉพาะผู้ที่มีสิทธิ์ Manage Server',
                flags: MessageFlags.Ephemeral,
            });
            return;
        }

        // ephemeral เสมอ — เหตุผลการถูกลงโทษเป็นเรื่องของเจ้าตัวกับผู้ดูแล
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const channelNames = new Map<string, string>();
        const guild = interaction.guild;

        if (guild) {
            for (const [id, channel] of guild.channels.cache) channelNames.set(id, channel.name);
        }

        const result = await explainLock({
            guildId,
            actorUserId: interaction.user.id,
            targetUserId: target?.id ?? interaction.user.id,
            channelId: interaction.options.getChannel('channel')?.id ?? null,
            channelNames,
        });

        if (!result.ok) {
            const lines = [`⚠️ ${result.reason}`];
            if (result.blockers?.length) {
                lines.push('', ...result.blockers.map((blocker) => `• ${blocker}`));
            }

            await interaction.editReply({ content: lines.join('\n').slice(0, MAX_DISCORD_MESSAGE) });
            return;
        }

        const lines = [result.answer];

        if (!result.confident) {
            lines.push('', '⚠️ หลักฐานที่มีไม่พอจะอธิบายได้ครบ');
        }

        if (result.limitations) {
            lines.push(`-# ข้อจำกัด: ${result.limitations}`);
        }

        lines.push(
            `-# ${result.model} · อ้างอิง ${result.citedRecordIds.length} รายการ` +
                ' · ไม่เห็นด้วยให้ใช้ /appeal เพื่อให้ผู้ดูแลพิจารณา',
        );

        await interaction.editReply({
            content: lines.join('\n').slice(0, MAX_DISCORD_MESSAGE),
            components: result.requestLogId ? [buildFeedbackRow(result.requestLogId)] : [],
        });
    },
};

export const aiCommands: CommandDefinition[] = [aiCommand, whyCommand];
