import { createHmac, randomBytes, randomInt } from 'node:crypto';

const EMAIL = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
export const EMAIL_CHALLENGE = /^[a-f0-9]{64}$/;
export const EMAIL_CODE = /^[0-9]{6}$/;
export const EMAIL_CODE_MINUTES = 8;

export function emailLoginConfig(values: { to: string; from: string; apiKey: string; codeKey: string }) {
  const { to, from, apiKey, codeKey } = values;
  if (!EMAIL.test(to) || !EMAIL.test(from) || !apiKey.startsWith('re_') || codeKey.length < 32) return null;
  return { to, from, apiKey, codeKey };
}

export function newEmailLoginChallenge() {
  return { token: randomBytes(32).toString('hex'), code: String(randomInt(100000, 1000000)) };
}

export function emailCodeDigest(codeKey: string, token: string, code: string) {
  return createHmac('sha256', codeKey).update(`dama-admin-email:v1:${token}:${code}`).digest('hex');
}

export async function deliverEmailCode(
  config: NonNullable<ReturnType<typeof emailLoginConfig>>,
  code: string,
  deliveryId: string,
  request: typeof fetch = fetch,
) {
  try {
    const response = await request('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': `admin-email-${deliveryId}`,
      },
      body: JSON.stringify({
        from: `Dama Rose <${config.from}>`,
        to: [config.to],
        subject: 'رمز الدخول إلى لوحة داما روز',
        text: `رمز الدخول إلى لوحة داما روز هو ${code}. الرمز صالح لمدة ${EMAIL_CODE_MINUTES} دقائق ويُستخدم مرة واحدة.`,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    const result = response.ok ? await response.json() : null;
    if (!response.ok) await response.body?.cancel();
    return typeof result?.id === 'string' && result.id.length > 0;
  } catch {
    return false;
  }
}
