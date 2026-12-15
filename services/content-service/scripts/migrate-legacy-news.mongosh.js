/*
 * Chuyển bản ghi `news` kiểu cũ (_id ObjectId, trường url/image/source/date) sang schema mới
 * (_id UUID dạng chuỗi, status, sourceUrl, authorUserId, sortAt...).
 *
 *   Chạy thử (mặc định, KHÔNG ghi gì):
 *     mongosh "mongodb://127.0.0.1:27017/badminton_content" --file scripts/migrate-legacy-news.mongosh.js
 *   Ghi thật:
 *     APPLY=1 mongosh "mongodb://127.0.0.1:27017/badminton_content" --file scripts/migrate-legacy-news.mongosh.js
 *
 * - Bản ghi cũ vốn đã công khai => status PUBLISHED, giữ nguyên createdAt/publishedAt.
 * - Thông tin không còn trong schema mới (image, source, date, _id cũ) được giữ trong `legacy`.
 * - Idempotent: chỉ xử lý document có _id kiểu ObjectId; xong thì xóa bản gốc để tránh trùng.
 * - `ratings` cũ KHÔNG được chuyển: thiếu bookingId và centerId UUID nên không thể xác minh.
 *   Collection `ratings` được để nguyên (chỉ đọc) — review mới nằm ở collection `reviews`.
 */
const apply = process.env.APPLY === '1';
const toIso = (value) => (value instanceof Date ? value : value ? new Date(value) : new Date());
const isHttp = (value) => typeof value === 'string' && /^https?:\/\//i.test(value);

const legacy = db.news.find({ _id: { $type: 'objectId' } }).toArray();
print(`Tìm thấy ${legacy.length} bản ghi news kiểu cũ (${apply ? 'GHI THẬT' : 'chạy thử'})`);

let migrated = 0;
for (const old of legacy) {
    const createdAt = toIso(old.createdAt);
    const publishedAt = toIso(old.publishedAt || old.createdAt);
    const doc = {
        _id: UUID().toString().toLowerCase(),
        title: String(old.title || 'Không có tiêu đề').slice(0, 250),
        summary: String(old.summary || '').slice(0, 2000),
        body: '',
        ...(isHttp(old.url) ? { sourceUrl: old.url } : {}),
        ...(old.category && old.category !== 'general' ? { category: String(old.category).slice(0, 100) } : {}),
        status: 'PUBLISHED',
        authorUserId: 'legacy-import',
        authorRole: 'super_admin',
        createdAt,
        updatedAt: toIso(old.updatedAt || old.createdAt),
        publishedAt,
        sortAt: publishedAt,
        legacy: { oldId: old._id.toString(), image: old.image, source: old.source, date: old.date, url: old.url },
    };
    print(`${apply ? 'Chuyển' : '[thử]'} ${old._id} -> ${doc._id}: ${doc.title}`);
    if (apply) {
        db.news.insertOne(doc);
        db.news.deleteOne({ _id: old._id });
    }
    migrated += 1;
}
print(`${apply ? 'Đã chuyển' : 'Sẽ chuyển'} ${migrated} bản ghi.`);
