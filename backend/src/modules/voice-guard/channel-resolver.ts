import type { Client, VoiceBasedChannel } from 'discord.js';

/**
 * หา voice channel จาก cache ก่อน แล้วค่อย fetch
 *
 * คืน `null` เมื่อ guild หรือ channel ถูกลบ / bot ถูกเตะออก — ผู้เรียกต้องจัดการ
 * กรณีนี้เอง ห้ามปล่อยให้ throw ทะลุขึ้นไปหยุด event handler
 */
export async function resolveVoiceChannel(
    client: Client,
    guildId: string,
    channelId: string,
): Promise<VoiceBasedChannel | null> {
    const guild = client.guilds.cache.get(guildId) ?? (await client.guilds.fetch(guildId).catch(() => null));
    if (!guild) return null;

    const channel =
        guild.channels.cache.get(channelId) ?? (await guild.channels.fetch(channelId).catch(() => null));
    if (!channel?.isVoiceBased()) return null;

    return channel;
}
