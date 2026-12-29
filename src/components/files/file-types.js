const MB = 1024 * 1024;
export const HEAD_BYTES = 4096;

export const SIZE_LIMITS = { image: 5 * MB, video: 500 * MB, document: 50 * MB };

const ascii = (head, start, end) => head.toString('latin1', start, end);
const isZip = (head) => ['PK\x03\x04', 'PK\x05\x06'].includes(ascii(head, 0, 4));
const isMp4 = (head) =>
  ascii(head, 4, 8) === 'ftyp' && !/^(qt|heic|heix|mif1|msf1|avif|avis|crx)/.test(ascii(head, 8, 12));
const isWebm = (head) => head.readUInt32BE(0) === 0x1a45dfa3 && ascii(head).includes('webm');

const JPEG = {
  type: 'image',
  mime: 'image/jpeg',
  matches: (head) => head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff,
};
const office = (mime, folder) => ({
  type: 'document',
  mime,
  matches: isZip,
  requiredEntries: ['[Content_Types].xml', folder],
});

const FILE_TYPES = {
  jpg: JPEG,
  jpeg: JPEG,
  png: { type: 'image', mime: 'image/png', matches: (head) => ascii(head, 0, 8) === '\x89PNG\r\n\x1a\n' },
  gif: { type: 'image', mime: 'image/gif', matches: (head) => /^GIF8[79]a/.test(ascii(head, 0, 6)) },
  webp: {
    type: 'image',
    mime: 'image/webp',
    matches: (head) => ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 12) === 'WEBP',
  },
  mp4: { type: 'video', mime: 'video/mp4', matches: isMp4 },
  webm: { type: 'video', mime: 'video/webm', matches: isWebm },
  pdf: { type: 'document', mime: 'application/pdf', matches: (head) => ascii(head, 0, 1024).includes('%PDF-') },
  docx: office('application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'word/'),
  pptx: office('application/vnd.openxmlformats-officedocument.presentationml.presentation', 'ppt/'),
  xlsx: office('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xl/'),
  zip: { type: 'document', mime: 'application/zip', matches: isZip },
};

export function findFileType(filename, allowedTypes) {
  const extension = /\.([a-z0-9]+)$/i.exec(filename)?.[1].toLowerCase();
  if (!extension || !Object.hasOwn(FILE_TYPES, extension)) return null;
  const fileType = FILE_TYPES[extension];
  return allowedTypes.includes(fileType.type) ? { extension, ...fileType } : null;
}
