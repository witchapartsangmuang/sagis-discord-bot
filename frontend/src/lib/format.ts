export function formatDuration(seconds: number): string {
  if (seconds <= 0) return "0 วินาที";

  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;

  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours} ชม.`);
  if (minutes > 0) parts.push(`${minutes} นาที`);
  if (rest > 0 && hours === 0) parts.push(`${rest} วินาที`);

  return parts.join(" ");
}

/**
 * NFR-04 — เวลาใน DB เป็น UTC แล้วแปลงตาม timezone ที่หน้าเว็บ
 * ปล่อยให้ browser ใช้ locale ของเครื่องผู้ใช้เอง
 */
export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export function formatRelative(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const minutes = Math.round(diffMs / 60_000);

  if (minutes < 1) return "เมื่อสักครู่";
  if (minutes < 60) return `${minutes} นาทีที่แล้ว`;

  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} ชม.ที่แล้ว`;

  return `${Math.round(hours / 24)} วันที่แล้ว`;
}
