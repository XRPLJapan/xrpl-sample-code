import { config } from 'dotenv';
import { z } from 'zod';

config();

const envSchema = z.object({
  NODE_ENV: z.enum(['devnet', 'testnet', 'mainnet'], {
    message: 'NODE_ENVが不正です',
  }),
  IOU_CURRENCY: z.string().min(1, {
    message: 'IOU_CURRENCYが不正です',
  }),
  MPT_ISSUANCE_ID: z
    .string()
    .optional()
    .transform((val) => (val === '' ? undefined : val)),
  DOMAIN_ID: z
    .string()
    .optional()
    .transform((val) => (val === '' ? undefined : val)),
  ISSUER_SEED: z.string().min(1, {
    message: 'ISSUER_SEEDが不正です',
  }),
  USER_SEED: z.string().min(1, {
    message: 'USER_SEEDが不正です',
  }),
  OUTSIDER_SEED: z
    .string()
    .optional()
    .transform((val) => (val === '' ? undefined : val)),
});

// 旧名 ISUEER_SEED（綴り誤り）からの移行: ISSUER_SEED が未設定なら旧名の値を使う
const { ISSUER_SEED, ISUEER_SEED: LEGACY_ISSUER_SEED } = process.env;
if (!ISSUER_SEED && LEGACY_ISSUER_SEED) {
  console.warn(
    '⚠️ 環境変数 ISUEER_SEED は非推奨です。.env の ISUEER_SEED を ISSUER_SEED に名前変更してください',
  );
}

export const env = envSchema.parse({
  ...process.env,
  ISSUER_SEED: ISSUER_SEED || LEGACY_ISSUER_SEED,
});
