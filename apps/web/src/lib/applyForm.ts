/** Cover-note counter logic shared by the ApplyDrawer (single source of truth). */
export interface CoverNoteStatus {
  /** Trimmed character count (the API trims before validating). */
  length: number;
  /** 20..2000 after trim. */
  ok: boolean;
  /** aria-live label shown next to the textarea. */
  label: string;
}

export const COVER_NOTE_MIN = 20;
export const COVER_NOTE_MAX = 2000;

export function coverNoteStatus(value: string): CoverNoteStatus {
  const length = value.trim().length;
  return {
    length,
    ok: length >= COVER_NOTE_MIN && length <= COVER_NOTE_MAX,
    label: `${length}/${COVER_NOTE_MAX} (min ${COVER_NOTE_MIN})`,
  };
}
