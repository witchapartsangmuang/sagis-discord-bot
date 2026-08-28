import { ApplicationCommandOptionType, PermissionFlagsBits } from 'discord.js';
import type { FastifyPluginAsync } from 'fastify';
import { env } from '../../shared/env.js';
import { requireUser } from '../plugins/auth.js';

/**
 * รายการ slash command ทั้งหมด สำหรับหน้า Commands ของ Dashboard
 *
 * ## ทำไมไม่ hardcode รายการไว้ที่หน้าเว็บ
 *
 * รายการนี้คือ **ของจริงที่ลงทะเบียนกับ Discord** — มันมาจาก `commands` ใน
 * `bot/commands/index.ts` ซึ่งเป็น array เดียวกับที่ `registerCommands()` ส่งขึ้น
 * Discord ตอน boot เอกสารกับของจริงจึงไม่มีทางไม่ตรงกัน วันที่ใครเพิ่มหรือลบคำสั่ง
 * หน้าเว็บเปลี่ยนตามเอง โดยไม่ต้องมีใครจำว่าต้องไปแก้อีกที่
 *
 * ## ทำไมไม่ผูกกับ guild
 *
 * คำสั่งถูกลงทะเบียนระดับ application ไม่ใช่ระดับ guild (ยกเว้นตอน dev ที่ใช้
 * `DEV_GUILD_ID`) ทุก server จึงเห็นชุดเดียวกัน endpoint นี้เลยใช้ `requireUser`
 * พอ ไม่ต้องมี `requireGuildAccess` เพราะไม่มีข้อมูลของ guild ไหนอยู่ในคำตอบเลย
 *
 * เจตนาไม่แตะ setting ของ guild ด้วย — ถ้าเอา `resolveMusicAvailability()` มาใส่
 * เพื่อบอกว่าคำสั่งไหนใช้ได้ตอนนี้ process ของ API จะต้องรู้จักพาธ binary ของเพลง
 * ทั้งที่ไม่เคยต้องใช้มัน สถานะว่าเปิดอยู่หรือไม่มีที่อยู่ของตัวเองอยู่แล้วในหน้า
 * Music กับ AI หน้านี้ทำหน้าที่เดียวคือเป็นเอกสารอ้างอิงว่ามีคำสั่งอะไรและใช้อย่างไร
 */

/**
 * รูปทรงของ option ที่เราอ่านจริง
 *
 * ประกาศเองแทนการใช้ union `APIApplicationCommandOption` ของ discord.js เพราะ
 * union นั้นแตกเป็นสิบกว่าสมาชิกตามชนิด option แล้ว `choices` กับ `min_value`
 * มีอยู่แค่บางสมาชิก การ narrow ให้ครบทุกกิ่งกินโค้ดหลายสิบบรรทัดเพื่ออ่านค่า
 * ไม่กี่ตัวที่ทุกกิ่งมีรูปเหมือนกันอยู่แล้ว
 */
type RawOption = {
    type: number;
    name: string;
    description: string;
    required?: boolean;
    autocomplete?: boolean;
    choices?: { name: string; value: string | number }[];
    min_value?: number;
    max_value?: number;
    max_length?: number;
};

const OPTION_TYPE_LABEL: Record<number, string> = {
    [ApplicationCommandOptionType.String]: 'text',
    [ApplicationCommandOptionType.Integer]: 'number',
    [ApplicationCommandOptionType.Boolean]: 'true/false',
    [ApplicationCommandOptionType.User]: 'member',
    [ApplicationCommandOptionType.Channel]: 'channel',
    [ApplicationCommandOptionType.Role]: 'role',
    [ApplicationCommandOptionType.Mentionable]: 'member or role',
    [ApplicationCommandOptionType.Number]: 'number',
    [ApplicationCommandOptionType.Attachment]: 'file',
};

/**
 * true = Discord ซ่อนคำสั่งจากสมาชิกทั่วไปให้เป็นค่าเริ่มต้น
 *
 * เป็นเพียงการซ่อนปุ่ม **ไม่ใช่ด่านสิทธิ์** ผู้ดูแล server ปรับทับได้จากหน้า
 * Integrations ด่านจริงคือ `access` ที่ประกาศไว้ในตัวคำสั่ง หน้าเว็บแสดงสองอย่างนี้
 * แยกกันเพื่อให้เห็นว่าอันไหนคือกฎและอันไหนคือการจัดหน้าตา
 */
function hiddenByDefault(permissions: string | null | undefined): boolean {
    if (!permissions) return false;

    try {
        return (BigInt(permissions) & PermissionFlagsBits.ManageGuild) !== 0n;
    } catch {
        return false;
    }
}

export const commandRoutes: FastifyPluginAsync = async (app) => {
    app.get('/api/commands', async (request, reply) => {
        const user = requireUser(request, reply);
        if (!user) return reply;

        /**
         * `import()` ในตัว handler ไม่ใช่ที่หัวไฟล์
         *
         * registry ลากคำสั่งเพลงมาด้วย ซึ่งลาก `player.ts` แล้วลาก `@discordjs/voice`
         * กับ libsodium ต่อ — ของที่ process ของ API ไม่เคยต้องใช้เลย การ import
         * แบบขี้เกียจทำให้ API boot เร็วเหมือนเดิม แล้วจ่ายค่านี้ครั้งเดียวตอนมี
         * คนเปิดหน้า Commands จริง (ESM cache โมดูลไว้ให้แล้วหลังครั้งแรก)
         */
        const { commands } = await import('../../bot/commands/index.js');

        return reply.send({
            /**
             * ตั้ง `DEV_GUILD_ID` = คำสั่งลงเป็น guild command ซึ่งเห็นเฉพาะ server นั้น
             * บอกไว้เพราะเป็นคำอธิบายที่ตรงที่สุดของอาการ "ทำไมพิมพ์ / แล้วไม่เห็นคำสั่ง"
             */
            registrationScope: env.DEV_GUILD_ID ? 'guild' : 'global',
            commands: commands.map((command) => ({
                name: command.name,
                description: command.data.description,
                category: command.category,
                access: command.access,
                requiresSameVoiceChannel: command.requiresSameVoiceChannel ?? false,
                usage: command.usage ?? [],
                notes: command.notes ?? null,
                hasAutocomplete: Boolean(command.autocomplete),
                hiddenFromMembersByDefault: hiddenByDefault(
                    command.data.default_member_permissions,
                ),
                options: ((command.data.options ?? []) as RawOption[]).map((option) => ({
                    name: option.name,
                    description: option.description,
                    required: option.required ?? false,
                    type: OPTION_TYPE_LABEL[option.type] ?? 'value',
                    autocomplete: option.autocomplete ?? false,
                    /** ชื่อที่ผู้ใช้เห็นในตัวเลือก ไม่ใช่ค่าที่ส่งไป — คนอ่านต้องพิมพ์ตามชื่อ */
                    choices: option.choices?.map((choice) => choice.name) ?? [],
                    min: option.min_value ?? null,
                    max: option.max_value ?? null,
                })),
            })),
        });
    });
};
