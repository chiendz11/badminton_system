/** Vi phạm ràng buộc unique của repository (bản ghi trùng). */
export class DuplicateRecordError extends Error { }

/** Lỗi trùng khóa của MongoDB (E11000). */
export const isMongoDuplicate = (error: unknown): boolean =>
    (error as { code?: number } | null)?.code === 11000;
