import { Transform } from 'node:stream';
import { fileTooLarge, unsupportedFile } from '../../libraries/errors.js';
import { HEAD_BYTES, SIZE_LIMITS } from './file-types.js';

const mismatch = () => unsupportedFile('Nội dung tệp không khớp với định dạng của tệp.');

export class FileInspector extends Transform {
  // Không đặt tên là size: lib-storage đọc Body.size làm tổng dung lượng.
  byteCount = 0;
  #fileType;
  #limit;
  #pending = [];
  #pendingBytes = 0;
  #isVerified = false;
  #missingEntries;
  #tail = '';

  constructor(fileType) {
    super();
    this.#fileType = fileType;
    this.#limit = SIZE_LIMITS[fileType.type];
    this.#missingEntries = new Set(fileType.requiredEntries);
  }

  _transform(chunk, encoding, callback) {
    this.byteCount += chunk.length;
    if (this.byteCount > this.#limit) {
      return callback(fileTooLarge(`Tệp quá lớn. Dung lượng tối đa là ${this.#limit / 1024 / 1024} MB.`));
    }
    this.#scanEntries(chunk);
    if (this.#isVerified) return callback(null, chunk);

    this.#pending.push(chunk);
    this.#pendingBytes += chunk.length;
    if (this.#pendingBytes < HEAD_BYTES) return callback();
    callback(this.#verifyHead());
  }

  _flush(callback) {
    const error = this.#isVerified ? null : this.#verifyHead();
    callback(error ?? (this.#missingEntries.size ? mismatch() : null));
  }

  #verifyHead() {
    const head = Buffer.concat(this.#pending);
    this.#pending = [];
    if (head.length < 12 || !this.#fileType.matches(head.subarray(0, HEAD_BYTES))) return mismatch();
    this.#isVerified = true;
    this.push(head);
    return null;
  }

  // Tên các mục trong tệp zip không bị nén, nên dò được khi stream mà không cần giữ cả tệp.
  #scanEntries(chunk) {
    if (!this.#missingEntries.size) return;
    const text = this.#tail + chunk.toString('latin1');
    for (const entry of this.#missingEntries) {
      if (text.includes(entry)) this.#missingEntries.delete(entry);
    }
    this.#tail = text.slice(-32);
  }
}
