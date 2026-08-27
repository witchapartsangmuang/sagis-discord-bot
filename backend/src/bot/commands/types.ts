import type {
    AutocompleteInteraction,
    ChatInputCommandInteraction,
    Client,
    RESTPostAPIChatInputApplicationCommandsJSONBody,
} from 'discord.js';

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
    data: RESTPostAPIChatInputApplicationCommandsJSONBody;
    handler: (context: CommandContext) => Promise<void>;
    /**
     * มีเฉพาะคำสั่งที่ตัวเลือกขึ้นกับ guild — เช่น `/ai` ที่ list model ตาม
     * `aiAllowedModels` ของ server นั้น ซึ่ง `addChoices()` ทำไม่ได้เพราะ
     * choices ถูก fix ตอนลงทะเบียนคำสั่งครั้งเดียวให้ทุก guild
     */
    autocomplete?: (context: AutocompleteContext) => Promise<void>;
};
