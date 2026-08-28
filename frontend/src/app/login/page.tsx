"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { discordLoginUrl } from "@/lib/api";

const ERROR_MESSAGES: Record<string, string> = {
    invalid_state: "Your sign-in expired or was interrupted. Please try again.",
    oauth_failed: "Discord rejected the sign-in. Please try again.",
    access_denied: "You cancelled the authorization on Discord.",
};

function LoginContent() {
    const params = useSearchParams();
    const error = params.get("error");

    return (
        <main className="flex flex-1 items-center justify-center p-6">
            <div className="w-full max-w-sm text-center">
                <h1 className="text-2xl font-semibold">Voice Guard</h1>
                <p className="mt-2 text-sm text-muted">
                    Sign in with Discord to manage your voice channel rules
                </p>

                {error && (
                    <p
                        role="alert"
                        className="mt-6 rounded-lg border border-danger/30 bg-danger/10 p-3 text-sm text-danger"
                    >
                        {ERROR_MESSAGES[error] ?? `Sign-in failed (${error})`}
                    </p>
                )}

                {/*
                    ใช้ <a> ไม่ใช่ next/link เพราะปลายทางคือ backend คนละ origin
                    และต้องให้ browser navigate จริงเพื่อให้ OAuth redirect ทำงาน
                */}
                <a
                    href={discordLoginUrl}
                    className="mt-6 inline-flex h-10 w-full items-center justify-center rounded-md bg-accent px-4 text-[15px] font-medium text-on-accent transition hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-strong"
                >
                    Sign in with Discord
                </a>

                <p className="mt-6 text-xs text-faint">
                    Only the <code>identify</code> scope is requested; admin rights are verified server-side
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
