# syntax=docker/dockerfile:1
#
# Image ของ backend — รัน API และ bot ไว้ใน container เดียวกัน
#
# ## ทำไมต้อง Docker ไม่ใช้ native runtime ของ Render
#
# Render native runtime ติดตั้ง apt package เพิ่มไม่ได้ แต่โปรเจกต์นี้ต้องมี
# `ffmpeg`, `yt-dlp` และ `deno` อยู่ในเครื่องจริง ไม่ใช่แค่ dependency ใน
# `package.json` — และยังต้องใช้ `bun` เป็น runtime ซึ่ง native runtime ไม่มีให้
#
# ## ทำไม API กับ bot อยู่ container เดียวกัน
#
# `control-server.ts` bind ที่ `127.0.0.1` ตายตัว และ `MUSIC_CONTROL_URL`
# มีค่าเริ่มต้นเป็น `http://127.0.0.1:3002` — สองฝั่งคุยกันผ่าน loopback
# ถ้าแยกเป็นคนละ service บน Render จะเป็นคนละ container และ loopback ใช้ไม่ได้
#
# การรวมไว้ด้วยกันจึงไม่ต้องแก้โค้ดเลย และประหยัดค่า instance ไปหนึ่งตัว
# แลกกับการที่ deploy ทีเดียวแล้ว bot หลุดจาก Discord ชั่วครู่พร้อมกับ API
FROM oven/bun:1-debian

ENV DEBIAN_FRONTEND=noninteractive

# `openssl` จำเป็นสำหรับ query engine ของ Prisma
# `ffmpeg` ใช้ทั้งถอดรหัสเสียงและ encode เป็น Ogg/Opus ให้ @discordjs/voice
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ffmpeg \
        ca-certificates \
        curl \
        unzip \
        openssl \
    && rm -rf /var/lib/apt/lists/*

# ------------------------------------------------------------------
# yt-dlp
#
# **ห้ามใช้ `apt install yt-dlp`** — รุ่นใน Debian เก่าเกินไปและไม่รู้จัก
# `--js-runtimes` ที่ `resolver.ts` ส่งให้ ทุกคำขอจะล้มทันที
#
# ใช้ `latest` โดยตั้งใจ ไม่ pin เวอร์ชัน เพราะ YouTube เปลี่ยนวิธีป้องกัน
# อยู่เรื่อย ๆ และ yt-dlp รุ่นเก่าจะพังภายในไม่กี่สัปดาห์ ถ้าต้องการ build
# ที่ทำซ้ำได้ให้ override ด้วย `--build-arg YTDLP_URL=<url ของ tag ที่ต้องการ>`
# ------------------------------------------------------------------
ARG YTDLP_URL=https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux
RUN curl -fsSL -o /usr/local/bin/yt-dlp "${YTDLP_URL}" \
    && chmod +x /usr/local/bin/yt-dlp \
    && /usr/local/bin/yt-dlp --version

# ------------------------------------------------------------------
# Deno — JS runtime ที่ yt-dlp เรียกใช้แก้ nsig challenge ของ YouTube
#
# ไม่มีตัวนี้ yt-dlp จะดึง URL ของสตรีมไม่ได้ ทั้งที่หาเมทาดาทาเจอ
# ------------------------------------------------------------------
ARG DENO_URL=https://github.com/denoland/deno/releases/latest/download/deno-x86_64-unknown-linux-gnu.zip
RUN curl -fsSL -o /tmp/deno.zip "${DENO_URL}" \
    && unzip -q /tmp/deno.zip -d /usr/local/bin \
    && rm /tmp/deno.zip \
    && chmod +x /usr/local/bin/deno \
    && /usr/local/bin/deno --version

WORKDIR /app

# คัดลอก manifest กับ schema ก่อน source เพื่อให้ layer ของ dependency
# ถูก cache ไว้ — `postinstall` เรียก `prisma generate` จึงต้องมี schema แล้ว
COPY package.json bun.lockb ./
COPY prisma ./prisma

# ยังไม่ตั้ง NODE_ENV=production ตรงนี้ เพราะ build ต้องใช้ devDependencies
# (`typescript` สำหรับ typecheck และ `concurrently` สำหรับรันสอง process)
RUN bun install --frozen-lockfile

COPY . .

# ประตูคุณภาพ — ถ้า type ไม่ผ่าน ให้ล้มตั้งแต่ build ดีกว่าไปตายตอน runtime
RUN bun run typecheck

# พาธของ binary ฝังไว้ใน image เลย ไม่ต้องให้คนตั้งใน Render dashboard
# เพราะมันเป็นสมบัติของ image ไม่ใช่ค่าที่ผู้ใช้ควรต้องรู้
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    MUSIC_YTDLP_PATH=/usr/local/bin/yt-dlp \
    MUSIC_FFMPEG_PATH=/usr/bin/ffmpeg \
    MUSIC_YTDLP_JS_RUNTIME=deno:/usr/local/bin/deno

# Render กำหนด $PORT มาให้เอง และ `env.PORT` อ่านค่านั้นไปใช้
EXPOSE 3001

CMD ["bun", "run", "start:all"]
