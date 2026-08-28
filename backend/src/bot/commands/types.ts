import type {
    AutocompleteInteraction,
    ChatInputCommandInteraction,
    Client,
    RESTPostAPIChatInputApplicationCommandsJSONBody,
} from 'discord.js';

/**
 * หมวดของคำสั่ง — ใช้จัดกลุ่มในหน้า Commands ของ Dashboard
 *
 * ## ทำไมประกาศที่นี่ ไม่ใช่ที่หน้าเว็บ
 *
 * ถ้าหน้าเว็บถือรายการคำสั่งเอง วันที่มีคนเพิ่มคำสั่งใหม่ใน Discord หน้าเว็บจะยัง
 * แสดงของเก่าโดยไม่มีอะไรฟ้อง — เอกสารที่ล้าสมัยเงียบ ๆ แย่กว่าไม่มีเอกสาร เพราะ
 * ผู้ดูแลเชื่อมันแล้วไปบอกสมาชิกผิด การเป็น field **บังคับ** ของ `CommandDefinition`
 * ทำให้ `tsc` ไม่ผ่านจนกว่าคำสั่งใหม่จะประกาศหมวดของตัวเอง
 */
export type CommandCategory = 'MEMBER' | 'MODERATOR' | 'AI' | 'MUSIC' | 'SYSTEM';

/**
 * ใครเรียกใช้ได้ — สรุปจากด่านจริงใน handler ไม่ใช่จาก `setDefaultMemberPermissions`
 *
 * ค่า default ที่ builder ประกาศเป็นเพียงการ **ซ่อนปุ่ม** ซึ่งผู้ดูแล server ปรับทับ
 * ได้จากหน้า Integrations ของ Discord ด่านจริงคือ `isModerator()` ใน handler
 * (ดู `helpers.ts`) ค่านี้จึงต้องสะท้อนด่านนั้น ไม่ใช่ค่าที่ Discord ใช้ซ่อนปุ่ม
 */
export type CommandAccess =
    /** ทุกคนใน server */
    | 'EVERYONE'
    /** ต้องมีสิทธิ์ Manage Server */
    | 'MODERATOR'
    /** ตาม `aiAllowedRoleIds` — ว่าง = เฉพาะ Manage Server */
    | 'AI_ROLE'
    /** ตาม `musicAllowedRoleIds` — ว่าง = ทุกคน */
    | 'MUSIC_ROLE';

export type CommandContext = {
    client: Client;
    interaction: ChatInputCommandInteraction;
    guildId: string;
};

/** context ของ autocomplete แยกจาก context ปกติ เพราะ interaction เป็นชนิดอื่น */
export type AutocompleteContext = {
    client: Client;
    interaction: AutocompleteInteraction;
    guildId: string;
};

/**
 * เก็บ `data` เป็น JSON ที่ผ่าน `toJSON()` แล้ว ไม่เก็บตัว builder
 *
 * เพราะ `SlashCommandBuilder` มี subtype หลายแบบตามว่าใส่ option อะไรไปแล้ว
 * (`SlashCommandOptionsOnlyBuilder`, `SlashCommandSubcommandsOnlyBuilder` …)
 * การประกาศ type รวมให้ครบทุกกรณีทำให้ registry เปราะโดยไม่ได้ประโยชน์อะไร
 */
export type CommandDefinition = {
    name: string;
    /** บังคับประกาศ เพื่อให้คำสั่งใหม่ไปโผล่ในหน้า Commands เองโดยไม่ต้องมีใครจำ */
    category: CommandCategory;
    access: CommandAccess;
    /** true = ต้องอยู่ในห้อง voice เดียวกับ bot — ผู้ดูแลข้ามด่านนี้ได้ */
    requiresSameVoiceChannel?: boolean;
    /**
     * ตัวอย่างที่พิมพ์ได้จริง
     *
     * `setDescription()` ของ Discord จำกัด 100 ตัวอักษรและต้องอ่านรู้เรื่องในบรรทัดเดียว
     * ในกล่องคำสั่ง จึงบอก "วิธีใช้" ไม่พอ ตัวอย่างเป็นที่เดียวที่บอกได้ว่าค่าที่ใส่
     * หน้าตาเป็นอย่างไร ซึ่งเป็นสิ่งที่คนอ่านเอกสารต้องการที่สุด
     */
    usage?: string[];
    /** ข้อควรรู้ที่ไม่ใช่ทั้ง description และตัวอย่าง */
    notes?: string;
    data: RESTPostAPIChatInputApplicationCommandsJSONBody;
    handler: (context: CommandContext) => Promise<void>;
    /**
     * มีเฉพาะคำสั่งที่ตัวเลือกขึ้นกับ guild — เช่น `/ai` ที่ list model ตาม
     * `aiAllowedModels` ของ server นั้น ซึ่ง `addChoices()` ทำไม่ได้เพราะ
     * choices ถูก fix ตอนลงทะเบียนคำสั่งครั้งเดียวให้ทุก guild
     */
    autocomplete?: (context: AutocompleteContext) => Promise<void>;
};
