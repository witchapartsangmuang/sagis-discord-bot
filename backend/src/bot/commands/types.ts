import type {
  ChatInputCommandInteraction,
  Client,
  RESTPostAPIChatInputApplicationCommandsJSONBody,
} from 'discord.js';

export type CommandContext = {
  client: Client;
  interaction: ChatInputCommandInteraction;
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
};
