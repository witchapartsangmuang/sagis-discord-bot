# syntax=docker/dockerfile:1
#
# Image ของ Dashboard
#
# ใช้ Docker แทน native runtime ของ Render เพราะโปรเจกต์นี้ใช้ `bun` เป็น
# package manager (มี `bun.lockb` ไม่มี `package-lock.json`) และ native runtime
# ของ Render ไม่มี bun ให้
FROM oven/bun:1-debian

WORKDIR /app

COPY package.json bun.lockb ./
RUN bun install --frozen-lockfile

COPY . .

# ------------------------------------------------------------------
# `NEXT_PUBLIC_*` ถูกฝังลงใน bundle ตอน build ไม่ใช่ตอน run
#
# ตั้งเป็นค่าว่างโดยตั้งใจ — `api.ts` ใช้ `??` ไม่ใช่ `||` ค่าว่างจึงอยู่รอด
# และทำให้ทุกคำขอกลายเป็น path ล้วน (`/api/...`) ยิงกลับมาที่ origin เดียวกัน
# แล้วให้ `rewrites()` ใน next.config ส่งต่อไป backend
#
# เหตุผลอยู่ใน DEPLOY_RENDER.md หัวข้อ "ทำไมต้อง proxy" — สรุปสั้น ๆ คือ
# cookie ของ session เป็น SameSite=Lax ซึ่งข้ามโดเมนไม่ได้
# ------------------------------------------------------------------
ARG NEXT_PUBLIC_API_BASE_URL=""
ENV NEXT_PUBLIC_API_BASE_URL=$NEXT_PUBLIC_API_BASE_URL

RUN bun run build

ENV NODE_ENV=production

EXPOSE 3000

# shell form เพราะต้องอ่าน $PORT ที่ Render กำหนดมาตอน runtime
CMD bunx next start -p ${PORT:-3000}
