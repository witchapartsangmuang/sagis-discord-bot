import type { NextConfig } from "next";

const nextConfig: NextConfig = {
    reactCompiler: true,

    /**
     * ส่งต่อ `/api/*` ไปยัง backend เมื่อตั้ง `API_PROXY_TARGET`
     *
     * ## ทำไมต้อง proxy ไม่ยิงข้ามโดเมนตรง ๆ
     *
     * cookie ของ session ตั้งเป็น `SameSite=Lax` (`api/routes/auth.ts`) ซึ่ง
     * เบราว์เซอร์จะ **ไม่ส่งไปกับคำขอข้ามไซต์** ตอน deploy จริงบน Render ถ้า
     * Dashboard อยู่ `sagis-web.onrender.com` และ API อยู่ `sagis-api.onrender.com`
     * สองชื่อนี้นับเป็นคนละไซต์ เพราะ `onrender.com` อยู่ใน Public Suffix List
     * ผลคือ login สำเร็จแต่ทุกคำขอถัดไปตอบ 401 — อาการที่หาสาเหตุยากมาก
     *
     * การ proxy ทำให้เบราว์เซอร์เห็นแค่โดเมนเดียว cookie จึงเป็น same-site
     * โดยไม่ต้องลดระดับความปลอดภัยเป็น `SameSite=None` และไม่ต้องพึ่ง CORS
     *
     * ปล่อยว่างไว้ตอน dev — ที่เครื่องตัวเองใช้ `NEXT_PUBLIC_API_BASE_URL`
     * ชี้ไป `localhost:3001` ตรง ๆ ซึ่ง `localhost` นับเป็นไซต์เดียวกันอยู่แล้ว
     */
    async rewrites() {
        const target = process.env.API_PROXY_TARGET?.replace(/\/$/, "");

        if (!target) return [];

        return [{ source: "/api/:path*", destination: `${target}/api/:path*` }];
    },
};

export default nextConfig;
