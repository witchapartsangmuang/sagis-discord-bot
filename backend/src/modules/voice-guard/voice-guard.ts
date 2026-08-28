import type { Client, GuildMember } from 'discord.js';
import { logger } from '../../shared/logger.js';
import {
    countCountableLeaves,
    recordVoiceActivity,
    resolveWindowStart,
    type IgnoreReason,
} from './activity-tracker.js';
import { findActiveCooldown, lockMember } from './cooldown-service.js';
import { resolveEscalation } from './escalation.js';
import { isDuplicateEvent } from './event-dedupe.js';
import { checkExemption } from './exemption-service.js';
import { detectModeratorAction } from './moderator-action.js';
import { consumeSystemMove } from '../voice-ops/system-move.js';
import { resolveRule, type ResolvedRule } from './rule-service.js';
import { voiceEventKey, type VoiceEvent } from './voice-event.js';
import { sendProgressiveWarning } from './warning-service.js';

const log = logger.child({ component: 'voice-guard' });

/**
 * Deterministic rule engine
 *
 * ## บันทึกทุกเหตุการณ์ ตัดสินเฉพาะที่เข้าเงื่อนไข
 *
 * ทุกเหตุการณ์ voice ถูกบันทึกลง `VoiceActivityEvent` เสมอ — เข้า ออก ย้ายห้อง
 * ไม่ว่าสมาชิกจะถูกยกเว้น กฎจะปิดอยู่ หรือ moderator เป็นผู้ย้าย
 *
 * การตัดสินตามเกณฑ์ BR-02 ใช้เฉพาะแถวที่นับได้ ซึ่งเงื่อนไขอยู่ที่
 * `countCountableLeaves()` ที่เดียว ไม่กระจายไปตามจุดที่ `return` ออกก่อนบันทึก
 *
 * ## ตัดสินทันทีทุกครั้งที่ออก
 *
 * ไม่มีการหน่วงเวลาหรือยกให้กรณี "กลับเข้ามาเร็ว" อีกแล้ว เพราะระบบแยกเน็ตหลุด
 * ออกจากการกดออกเองไม่ได้จริง — ทั้งสองกรณีส่งสัญญาณเหมือนกันเป๊ะ การยกให้
 * จึงกลายเป็นช่องหลบกฎแทนที่จะเป็นความยุติธรรม
 *
 * ผลพลอยได้: `Connect = Deny` ถูกตั้งขณะที่สมาชิกอยู่นอกห้องเสมอ ซึ่งตรงกับ
 * เจตนาของ AC-01 มากกว่าการหน่วงแล้วตัดสินตอนเขากลับเข้ามาแล้ว
 *
 * ไม่มี AI และไม่มีการสุ่มใด ๆ เข้ามาเกี่ยวข้อง — ผลลัพธ์ขึ้นกับข้อมูลใน DB
 * และค่ากฎเท่านั้น เพื่อให้อธิบายย้อนหลังและเขียน regression test ได้
 */
export async function handleVoiceEvent(client: Client, event: VoiceEvent): Promise<void> {
    // Phase 2 item 5 — Discord ส่ง event ซ้ำได้ตอน resume session
    if (isDuplicateEvent(voiceEventKey(event))) {
        log.debug({ type: event.type, userId: event.userId }, 'duplicate event dropped');
        return;
    }

    const occurredAt = new Date();

    switch (event.type) {
        // BR-01 — mute/unmute/กล้อง ไม่ใช่การเปลี่ยนห้อง ไม่บันทึกและไม่นับ
        case 'STATE_CHANGE':
            log.trace({ type: event.type, userId: event.userId }, 'state change ignored');
            return;

        case 'JOIN':
            await onJoin(event.guildId, event.channelId, event.userId, occurredAt);
            return;

        case 'LEAVE':
            await onLeave({
                client,
                member: event.member,
                guildId: event.guildId,
                channelId: event.channelId,
                userId: event.userId,
                wasMove: false,
                destinationChannelId: null,
                occurredAt,
            });
            return;

        // DEC-01 — การย้ายจาก A ไป B นับเป็นการออกจาก A
        // ประวัติจะได้ 2 แถว: MOVE ออกจาก A และ JOIN เข้า B
        case 'MOVE':
            await onJoin(event.guildId, event.toChannelId, event.userId, occurredAt);
            await onLeave({
                client,
                member: event.member,
                guildId: event.guildId,
                channelId: event.fromChannelId,
                userId: event.userId,
                wasMove: true,
                destinationChannelId: event.toChannelId,
                occurredAt,
            });
            return;
    }
}

/**
 * เข้าห้อง — บันทึกเสมอ
 *
 * การเข้าห้องไม่ถูกนำไปนับตามเกณฑ์ BR-02 อยู่แล้ว เพราะ `countCountableLeaves()`
 * กรองด้วย `eventType` จึงไม่ต้องใส่ `ignoredReason` ให้แถวประเภทนี้
 */
async function onJoin(
    guildId: string,
    channelId: string,
    userId: string,
    occurredAt: Date,
): Promise<void> {
    await recordVoiceActivity({ guildId, channelId, userId, eventType: 'JOIN', occurredAt });

    log.debug({ guildId, channelId, userId }, 'join recorded');
}

type LeaveInput = {
    client: Client;
    member: GuildMember;
    guildId: string;
    channelId: string;
    userId: string;
    wasMove: boolean;
    destinationChannelId: string | null;
    occurredAt: Date;
};

/**
 * หาเหตุผลที่เหตุการณ์นี้ไม่ควรถูกนับ — `undefined` = นับได้
 *
 * แยกเป็นฟังก์ชันเพื่อให้ทุกเงื่อนไขที่ทำให้ "ไม่นับ" อยู่ที่เดียว และเพื่อบังคับว่า
 * ทุกเส้นทางต้องผ่านการบันทึกก่อน ไม่ใช่ `return` ทิ้งแบบเดิม
 */
function resolveIgnoreReason(
    rule: ResolvedRule,
    wasMove: boolean,
    exempt: boolean,
    moderatorAction: { kind: 'MOVE' | 'DISCONNECT' } | null,
    systemMove: boolean,
): IgnoreReason | undefined {
    /**
     * bot เป็นผู้ย้ายเอง — ตรวจก่อนทุกข้อ
     *
     * เป็นข้อเดียวที่เรา **รู้แน่นอน** ไม่ได้อนุมานจากหลักฐานภายนอกเหมือน
     * `detectModeratorAction()` ที่อ่าน audit log และใช้ไม่ได้เมื่อ bot ไม่มีสิทธิ์
     * การนับการย้ายที่ bot สั่งเองเป็นความผิดของสมาชิก คือการลงโทษคนที่ไม่ได้ทำอะไร
     */
    if (systemMove) return 'SYSTEM_MOVE';
    if (!rule.enabled) return 'RULE_DISABLED';
    if (wasMove && !rule.countChannelMoves) return 'MOVE_NOT_COUNTED';
    if (exempt) return 'EXEMPT_MEMBER';
    if (moderatorAction) {
        return moderatorAction.kind === 'MOVE' ? 'MODERATOR_MOVE' : 'MODERATOR_DISCONNECT';
    }
    return undefined;
}

async function onLeave(input: LeaveInput): Promise<void> {
    const { guildId, channelId, userId, occurredAt } = input;
    const scope = { guildId, channelId, userId, wasMove: input.wasMove };
    const eventType = input.wasMove ? 'MOVE' : 'LEAVE';

    // อ่านครั้งเดียวแล้วหายไป จึงต้องอ่านก่อนเส้นทางไหนจะ return ออกไป
    const systemMove = consumeSystemMove(guildId, userId);

    // AC-01 กำหนดว่าสมาชิกต้องไม่เข้าห้องได้แม้ชั่วขณะ ทุก round-trip ไป DB
    // จึงหน่วงเวลาถึงจุดที่ตั้ง Connect = Deny — query ที่ไม่ขึ้นต่อกันต้องยิงขนานกัน
    const [rule, exemption, moderatorAction] = await Promise.all([
        resolveRule(guildId, channelId, occurredAt),
        checkExemption(input.member),
        detectModeratorAction(input.member.guild, userId, input.destinationChannelId),
    ]);

    const ignoredReason = resolveIgnoreReason(
        rule,
        input.wasMove,
        exemption.exempt,
        moderatorAction,
        systemMove,
    );

    // บันทึกก่อนตัดสินใจเสมอ — ประวัติต้องครบแม้เหตุการณ์นี้จะไม่ถูกนำไปนับ
    if (ignoredReason) {
        await recordVoiceActivity({
            guildId,
            channelId,
            userId,
            eventType,
            occurredAt,
            wasMove: input.wasMove,
            ignoredReason,
        });

        log.debug({ ...scope, ignoredReason }, 'event recorded but not counted');
        return;
    }

    const [, active] = await Promise.all([
        recordVoiceActivity({
            guildId,
            channelId,
            userId,
            eventType,
            occurredAt,
            wasMove: input.wasMove,
        }),
        findActiveCooldown(guildId, channelId, userId),
    ]);

    // ยังถูกระงับอยู่ — เก็บประวัติไว้แต่ไม่ประเมินซ้ำ
    if (active) {
        log.debug({ ...scope, cooldownId: active.id }, 'cooldown already active, skipping evaluation');
        return;
    }

    await evaluate(input, rule, occurredAt);
}

/** BR-02 — ตัดสินจากจำนวนครั้งที่นับได้ใน sliding window */
async function evaluate(
    input: LeaveInput,
    rule: ResolvedRule,
    occurredAt: Date,
): Promise<void> {
    const { guildId, channelId, userId } = input;
    const scope = { guildId, channelId, userId };

    const since = await resolveWindowStart({
        guildId,
        channelId,
        userId,
        windowSeconds: rule.windowSeconds,
        now: occurredAt,
    });

    const leaveCount = await countCountableLeaves({ guildId, channelId, userId, since });

    // Phase 2 item 8 — ครบเกณฑ์พอดี คือเหลืออีกครั้งเดียวจะถูกระงับ
    if (leaveCount === rule.allowedLeaveCount) {
        const channelName =
            input.member.guild.channels.cache.get(channelId)?.name ?? `channel ${channelId}`;

        await sendProgressiveWarning({
            member: input.member,
            guildId,
            channelId,
            channelName,
            leaveCount,
            threshold: rule.allowedLeaveCount,
            windowSeconds: rule.windowSeconds,
            cooldownSeconds: rule.cooldownSeconds,
        });
    }

    // BR-02 — recentLeaveCount > allowedLeaveCount
    if (leaveCount <= rule.allowedLeaveCount) {
        log.debug(
            { ...scope, leaveCount, allowedLeaveCount: rule.allowedLeaveCount, windowStart: since },
            'under threshold, no action',
        );
        return;
    }

    // Phase 4B item 5 — ถูกระงับซ้ำในช่วงเวลาสั้น ๆ ได้ cooldown ที่ยาวขึ้นตามขั้น
    const escalation = await resolveEscalation({
        guildId,
        channelId,
        userId,
        rule,
        now: occurredAt,
    });

    log.info(
        {
            ...scope,
            leaveCount,
            allowedLeaveCount: rule.allowedLeaveCount,
            ruleSource: rule.source,
            appliedSchedule: rule.appliedSchedule?.id ?? null,
            escalationLevel: escalation.escalationLevel,
            cooldownSeconds: escalation.cooldownSeconds,
        },
        'threshold exceeded, locking member',
    );

    await lockMember({
        client: input.client,
        guildId,
        channelId,
        userId,
        cooldownSeconds: escalation.cooldownSeconds,
        leaveCount,
        ruleVersion: rule.version,
        escalationLevel: escalation.escalationLevel,
        atCeiling: escalation.atCeiling,
        triggeredAt: occurredAt,
    });
}
