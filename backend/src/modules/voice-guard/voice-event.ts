import type { GuildMember, VoiceState } from 'discord.js';

type BaseVoiceEvent = {
    guildId: string;
    userId: string;
    member: GuildMember;
    /**
     * Voice session ของ Discord — เปลี่ยนทุกครั้งที่ต่อ voice ใหม่
     * ใช้แยก event ที่ถูกส่งซ้ำ ออกจากการออกจริงรอบใหม่ (Phase 2 item 5)
     */
    sessionId: string | null;
};

/**
 * BR-01 / FR-BOT-02 — แยกเหตุการณ์ voice ออกเป็น 4 ประเภท
 *
 * `STATE_CHANGE` คือ mute/unmute/deaf/เปิดปิดกล้อง โดยยังอยู่ห้องเดิม
 * และ **ต้องไม่ถูกนับเป็นการออก**
 */
export type VoiceEvent =
    | (BaseVoiceEvent & { type: 'JOIN'; channelId: string })
    | (BaseVoiceEvent & { type: 'LEAVE'; channelId: string })
    | (BaseVoiceEvent & { type: 'MOVE'; fromChannelId: string; toChannelId: string })
    | (BaseVoiceEvent & { type: 'STATE_CHANGE'; channelId: string });

export function classifyVoiceState(oldState: VoiceState, newState: VoiceState): VoiceEvent | null {
    const guildId = newState.guild.id;

    // ตอน LEAVE ตัว newState.member ยังมาพร้อม payload ของ Discord
    // จึงไม่ต้องใช้ GuildMembers privileged intent
    const member = newState.member ?? oldState.member;
    if (!member) return null;

    const base: BaseVoiceEvent = {
        guildId,
        userId: member.id,
        member,
        sessionId: newState.sessionId ?? oldState.sessionId,
    };

    const from = oldState.channelId;
    const to = newState.channelId;

    if (from === null && to !== null) {
        return { ...base, type: 'JOIN', channelId: to };
    }

    if (from !== null && to === null) {
        return { ...base, type: 'LEAVE', channelId: from };
    }

    if (from !== null && to !== null && from !== to) {
        return { ...base, type: 'MOVE', fromChannelId: from, toChannelId: to };
    }

    if (from !== null && to !== null) {
        return { ...base, type: 'STATE_CHANGE', channelId: from };
    }

    return null;
}

/**
 * คีย์ที่ระบุ "การเปลี่ยนสถานะครั้งนี้" อย่างเจาะจง
 *
 * ใช้ tuple ของ from → to บวก sessionId เพราะการออกรอบใหม่จริง ๆ ต้องต่อ voice ใหม่
 * ซึ่งทำให้ sessionId เปลี่ยน — ต่างจาก event ที่ Discord ส่งซ้ำ ที่ทุกอย่างเหมือนเดิม
 * ถ้าใช้แค่ from → to จะเผลอตัดการกดออกซ้ำเร็ว ๆ ของผู้ใช้จริงทิ้งไปด้วย
 */
export function voiceEventKey(event: VoiceEvent): string {
    const transition =
        event.type === 'MOVE'
            ? `${event.fromChannelId}->${event.toChannelId}`
            : event.type === 'LEAVE'
                ? `${event.channelId}->null`
                : event.type === 'JOIN'
                    ? `null->${event.channelId}`
                    : `${event.channelId}->${event.channelId}`;

    return `${event.guildId}:${event.userId}:${event.type}:${transition}:${event.sessionId ?? '-'}`;
}
