export async function readAttachmentRange(request: { url: string; start: number; end: number; size: number },
  base = document.body.dataset.resourceBase!, requestBytes = fetch) {
  const { url, start, end, size } = request;
  if (new URL(url).origin !== new URL(base).origin)
    throw Error('Unexpected attachment origin.');
  const response = await requestBytes(url, { cache: 'no-store', headers: { Range: 'bytes=' + start + '-' + end } });
  if (response.status === 206 && response.headers.get('Content-Range') === `bytes ${start}-${end}/${size}`) {
    const data = await response.arrayBuffer();
    if (data.byteLength === end - start + 1) return data;
  }
  // Earlier hosts can return the complete file instead of the first range.
  if (response.status === 200 && !start) {
    const data = await response.arrayBuffer();
    if (data.byteLength === size) return data;
  }
  throw Error('Unexpected attachment range response: ' + response.status);
}
