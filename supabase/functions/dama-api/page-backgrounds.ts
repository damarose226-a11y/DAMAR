import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.121.0';
import { validImageUpload } from './media-validation.ts';
import { imageParts } from './security.ts';

export const backgroundPages = new Set([
  'index', 'about', 'baklava', 'bestsellers', 'cart', 'contact', 'custom-order', 'dry',
  'gifts', 'icecream', 'kunafa', 'menu', 'offers', 'product', 'qashtah', 'privacy', 'terms',
]);

const metadataColumns = 'opacity,revision,image_version';
const revisionPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const imagePattern = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/;
const noStore = { 'cache-control': 'no-store' };

type Background = { opacity: number; revision: string; image_version: string | null };

function metadata(page: string, row: Background | null) {
  return {
    image: row?.image_version ? `/api/page-background/${page}/image?v=${row.image_version}` : '',
    opacity: row?.opacity ?? 35,
    revision: row?.revision ?? null,
  };
}

function validImage(image: string) {
  return image.length <= 2_500_000 && imagePattern.test(image) && validImageUpload(image);
}

export async function readPageBackground(db: SupabaseClient, page: string, image: boolean, version: string | null) {
  if (!image) {
    const { data, error } = await db.from('page_backgrounds').select(metadataColumns).eq('page', page).maybeSingle();
    if (error) throw error;
    return Response.json(metadata(page, data), { headers: noStore });
  }

  if (version !== null && !revisionPattern.test(version)) return new Response(null, { status: 404, headers: noStore });
  const query = db.from('page_backgrounds').select('image_data').eq('page', page);
  const { data, error } = await (version ? query.eq('image_version', version) : query).maybeSingle();
  if (error) throw error;
  const stored = data?.image_data;
  const imageData = typeof stored === 'string' && imagePattern.test(stored) ? imageParts(stored) : null;
  if (!imageData) return new Response(null, { status: 404, headers: noStore });

  return new Response(Uint8Array.from(atob(imageData.base64), character => character.charCodeAt(0)), {
    headers: {
      'content-type': imageData.mime,
      'x-content-type-options': 'nosniff',
      'cache-control': version ? 'public, max-age=86400, immutable' : 'no-store',
    },
  });
}

export async function savePageBackground(db: SupabaseClient, page: string, body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return Response.json({ error: 'invalid_background_settings' }, { status: 400, headers: noStore });
  }
  const { image, opacity, revision } = body as Record<string, unknown>;
  if (typeof opacity !== 'number' || !Number.isInteger(opacity) || opacity < 0 || opacity > 100 ||
      (revision != null && (typeof revision !== 'string' || !revisionPattern.test(revision)))) {
    return Response.json({ error: 'invalid_background_settings' }, { status: 400, headers: noStore });
  }
  if (image != null && image !== '' && (typeof image !== 'string' || !validImage(image))) {
    return Response.json({ error: 'invalid_background_image' }, { status: 400, headers: noStore });
  }

  const { data: current, error: readError } = await db.from('page_backgrounds').select(metadataColumns).eq('page', page).maybeSingle();
  if (readError) throw readError;
  const currentRevision = current?.revision ?? null;
  const conflict = () => Response.json({ error: 'background_changed' }, { status: 409, headers: noStore });
  if (revision !== undefined && revision !== currentRevision) return conflict();

  const changes: { opacity: number; revision: string; image_data?: string | null; image_version?: string | null } = {
    opacity, revision: crypto.randomUUID(),
  };
  if (typeof image === 'string') {
    changes.image_data = image || null;
    changes.image_version = image ? changes.revision : null;
  }

  const table = db.from('page_backgrounds');
  const write = currentRevision
    ? table.update(changes).eq('page', page).eq('revision', currentRevision)
    : table.insert({ page, ...changes });
  const { data, error } = await write.select(metadataColumns).maybeSingle();
  if (error?.code === '23505') return conflict();
  if (error) throw error;
  if (!data) return conflict();
  return Response.json({ ok: true, ...metadata(page, data) }, { headers: noStore });
}
