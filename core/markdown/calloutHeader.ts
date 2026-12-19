export const calloutCandidate = /^\[![^\]\r\n]+\]/;

export const calloutHeaderPattern =
  /^\[!([^|\]\r\n]+)(\|[^\]\r\n]*)?\]([+-]?)(?=[ \t]|$)/;
