import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
    { ignores: ['dist/**', 'node_modules/**'] },
    js.configs.recommended,
    ...tseslint.configs.recommendedTypeChecked,
    {
        languageOptions: {
            parserOptions: {
                projectService: true,
                tsconfigRootDir: import.meta.dirname,
            },
        },
        rules: {
            '@typescript-eslint/consistent-type-imports': 'error',
            '@typescript-eslint/no-unused-vars': [
                'error',
                { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
            ],
        },
    },
    {
        /**
         * route registrar ของ Fastify ถูกบังคับให้เป็น `async` ด้วย type ของ framework
         *
         * ทุกไฟล์ในโฟลเดอร์นี้ export ตัวแปรชนิด `FastifyPluginAsync` ซึ่งนิยามไว้ว่า
         * `(instance, opts) => Promise<void>` — ถอด `async` ออกแล้ว `tsc` ล้มทันทีด้วย
         * `Type 'void' is not assignable to type 'Promise<void>'` ส่วนข้างในตัว registrar
         * เป็นการเรียก `app.get()`/`app.post()` ที่ไม่มีอะไรต้อง `await` จริง
         *
         * `require-await` จึงรายงาน 13 จุดที่แก้ตามไม่ได้ ทางเลือกอื่นคือเปลี่ยนไปใช้
         * `FastifyPluginCallback` ที่ต้องเรียก `done()` เอง ซึ่งแลกความสะอาดของ lint
         * ด้วยความเสี่ยงที่ลืมเรียก `done()` แล้ว API ค้างตอน boot โดยไม่มี error —
         * ไม่คุ้ม
         *
         * ปิดเฉพาะกฎนี้เฉพาะโฟลเดอร์นี้ กฎอื่นยังทำงานครบ
         */
        files: ['src/api/routes/**/*.ts'],
        rules: {
            '@typescript-eslint/require-await': 'off',
        },
    },
    {
        files: ['eslint.config.mjs'],
        extends: [tseslint.configs.disableTypeChecked],
    },
);
