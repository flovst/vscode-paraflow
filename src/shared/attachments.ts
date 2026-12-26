export interface AttachmentInput {
  name: string;
  type: string;
  data: ArrayBuffer;
}
export interface AttachmentRequest {
  type: 'attach';
  id: number;
  paste: boolean;
  files: AttachmentInput[];
  pick?: boolean;
}
export interface AttachmentResult {
  type: 'attached';
  id: number;
  markdown: string;
  errors: string[];
}

export function isAttachmentRequest(value: AttachmentRequest) {
  return Number.isSafeInteger(value.id) && typeof value.paste === 'boolean' &&
    Array.isArray(value.files) && (value.pick === true ? value.files.length === 0 : value.files.length > 0) && value.files.every(file =>
      file && typeof file.name === 'string' && typeof file.type === 'string' && file.data instanceof ArrayBuffer);
}
