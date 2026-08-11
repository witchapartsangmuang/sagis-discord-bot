"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { discordLoginUrl } from "@/lib/api";

const ERROR_MESSAGES: Record<string, string> = {
  invalid_state: "การ login หมดอายุหรือถูกขัดจังหวะ กรุณาลองใหม่",
  oauth_failed: "Discord ปฏิเสธการเข้าสู่ระบบ กรุณาลองใหม่",
  access_denied: "คุณยกเลิกการอนุญาตที่หน้า Discord",
};

function LoginContent() {
  const params = useSearchParams();
  const error = params.get("error");

  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <div className="w-full max-w-sm text-center">
        <h1 className="text-2xl font-semibold">Voice Guard</h1>
        <p className="mt-2 text-sm text-black/60 dark:text-white/60">
          เข้าสู่ระบบด้วย Discord เพื่อจัดการกฎของ Voice Channel
        </p>

        {error && (
          <p
            role="alert"
            className="mt-6 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-800 dark:text-red-300"
          >
            {ERROR_MESSAGES[error] ?? `เข้าสู่ระบบไม่สำเร็จ (${error})`}
          </p>
        )}

        {/*
          ใช้ <a> ไม่ใช่ next/link เพราะปลายทางคือ backend คนละ origin
          และต้องให้ browser navigate จริงเพื่อให้ OAuth redirect ทำงาน
        */}
        <a
          href={discordLoginUrl}
          className="mt-6 inline-flex w-full items-center justify-center rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-500"
        >
          เข้าสู่ระบบด้วย Discord
        </a>

        <p className="mt-6 text-xs text-black/40 dark:text-white/40">
          ระบบขอเฉพาะสิทธิ์ <code>identify</code> และตรวจสิทธิ์ผู้ดูแลจากฝั่ง server
        </p>
      </div>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<main className="flex-1" />}>
      <LoginContent />
    </Suspense>
  );
}
