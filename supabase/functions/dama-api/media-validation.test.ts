import { validImageUpload } from './media-validation.ts';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABAQAAAAA3bvkkAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==';
const widePng = 'iVBORw0KGgoAAAANSUhEUgAAF3EAAAABAQAAAABG6q30AAAAD0lEQVR4nGNgGAWjYOQAAALwAAHDn0IpAAAAAElFTkSuQmCC';

Deno.test('accepts raster images with permitted dimensions', () => {
  if (!validImageUpload('data:image/png;base64,' + png)) throw new Error('Valid PNG was rejected');
  if (validImageUpload('data:image/png;base64,' + widePng)) throw new Error('PNG exceeds the dimension limit');
  if (validImageUpload('data:image/gif;base64,' + png)) throw new Error('Mismatched file type was accepted');
});
