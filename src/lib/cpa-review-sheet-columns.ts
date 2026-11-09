import {
  CPA_REVIEW_COLUMNS,
  CPA_REVIEW_SHEET_COLUMN_MAP,
  CPA_REVIEW_STATUS_OPTIONS,
  CPA_REVIEW_YEARS,
  CPA_REVIEW_KEY_TO_SHEET_COLUMN,
  yearEfileDateKey,
  yearNoteKey,
  yearAmountKey,
  yearAdjustmentKey,
  yearTotalColumnIndex,
} from "./cpa-review-columns";
import { CellWrite, NoteWrite } from "./google-sheets";
import { columnIndexToLetter } from "./spreadsheet-letters";
import { formatDateValue, formatDateOfBirth } from "./date-format";
import type { CpaReviewRecord, SelectOption } from "./types";

export function letterFor(index: number): string {
  return columnIndexToLetter(index);
}

const COLUMN_BY_KEY = new Map(CPA_REVIEW_COLUMNS.map((c) => [c.key, c]));

/** Xây danh sách cell cần ghi cho 1 dòng — ghi TOÀN BỘ A-AH mỗi lần (đơn giản/chắc chắn
 * đúng, đánh đổi hiệu năng nhỏ chấp nhận được, cùng lựa chọn với thiết kế trước). Tên
 * Processor/Agent lấy qua `resolveUserName` (tra theo `custom.processorUserId`/
 * `custom.agentUserId`, ưu tiên tên đã ánh xạ ngược trong Sheet nếu có). */
export function buildCpaReviewSheetCells(
  record: CpaReviewRecord,
  resolveUserName: (userId: string | null) => string,
  /** Options hiện tại của cột "CRM Source" (lấy động từ cột Status của Case, xem
   * caseStatusOptionsForCrmSource trong cpa-review-columns.ts) — cần truyền vào vì đây là
   * MODULE THUẦN không tự fetch DB, nơi gọi (cpa-review-sheet-sync.ts) chịu trách nhiệm đọc
   * AppConfig.columns rồi truyền xuống. */
  crmSourceOptions: SelectOption[]
): CellWrite[] {
  const cells: CellWrite[] = [];
  const custom = record.custom;

  for (const [indexStr, key] of Object.entries(CPA_REVIEW_SHEET_COLUMN_MAP)) {
    const index = Number(indexStr);
    if (key === "processorUserId") {
      cells.push({ column: letterFor(index), value: resolveUserName((custom.processorUserId as string) ?? null) });
      continue;
    }
    if (key === "agentUserId") {
      cells.push({ column: letterFor(index), value: resolveUserName((custom.agentUserId as string) ?? null) });
      continue;
    }
    const value = custom[key];
    if (value === null || value === undefined || value === "") continue;
    // Tên khách hàng trên Sheet thật có link tới hồ sơ gốc (tax.agentc3.com) ở CHÍNH ô Name
    // (thêm 2026-08-14, đọc được qua `custom.nameLink` lúc import/webhook) — ghi lại bằng
    // công thức HYPERLINK thay vì text thường để KHÔNG xoá mất link mỗi lần app đẩy lại
    // dòng (mọi lần push trước đây đều ghi text thường, xoá sạch link Admin/Agent đã gắn).
    if (key === "name" && typeof custom.nameLink === "string" && custom.nameLink.trim()) {
      const url = custom.nameLink.trim().replace(/"/g, '""');
      const label = String(value).replace(/"/g, '""');
      cells.push({ column: letterFor(index), value: `=HYPERLINK("${url}","${label}")`, isFormula: true });
      continue;
    }
    const col = COLUMN_BY_KEY.get(key);
    if (col?.type === "select") {
      const options = key === "crmSource" ? crmSourceOptions : (col.options ?? []);
      const opt = options.find((o) => o.id === value);
      cells.push({ column: letterFor(index), value: opt?.label ?? String(value) });
      continue;
    }
    // Cột kiểu ngày lưu ISO "YYYY-MM-DD" trong custom — ghi thẳng ISO lên Sheet trước đây
    // không khớp định dạng mm/dd/yy đang dùng ở mọi nơi khác (app + các dòng có sẵn trên
    // chính Sheet này), gây lệch định dạng giữa app và Sheet (báo cáo thật 2026-08-15).
    if (col?.type === "date" && typeof value === "string") {
      cells.push({ column: letterFor(index), value: formatDateValue(value, "mdy2") });
      continue;
    }
    // DOB kiểu "text" (không phải "date", có thể chứa 2 ngày cách nhau bằng \n — xem
    // cpa-review-columns.ts) nên KHÔNG rơi vào nhánh date ở trên — trước đây ghi thẳng ISO
    // thô lên Sheet, không đúng mm/dd/yyyy như app hiển thị (báo cáo thật 2026-08-16). Format
    // riêng từng dòng (nếu có 2 ngày) bằng formatDateOfBirth (LUÔN 4 số năm, khác mdy2 2 số
    // năm dùng cho các cột ngày khác).
    if (key === "dob" && typeof value === "string") {
      // Hồ sơ 2 người: 2 ngày có thể cách nhau bằng "\n", "\r\n", khoảng trắng hoặc dấu phẩy
      // tuỳ nguồn nhập — tách theo mọi khoảng trắng/dấu phẩy (ngày không chứa khoảng trắng),
      // đổi từng ngày ISO sang mm/dd/yyyy rồi nối lại bằng "\n" (bug thật 2026-11: chuỗi
      // "1971-12-19 1961-05-16" không khớp regex 1 ngày nên đẩy nguyên ISO lên Sheet).
      const tokens = value.split(/[\s,;]+/).filter(Boolean);
      const formatted = tokens.every((t) => /^\d{4}-\d{2}-\d{2}$/.test(t) || /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(t))
        ? tokens.map((t) => formatDateOfBirth(t)).join("\n")
        : value.split("\n").map((seg) => formatDateOfBirth(seg.trim())).join("\n");
      cells.push({ column: letterFor(index), value: formatted });
      continue;
    }
    // "phone" có thể chứa 2 số (Taxpayer + Spouse) — dữ liệu lưu trong custom không luôn dùng
    // "\n" làm dấu phân cách nhất quán (có nơi lưu cách nhau bằng khoảng trắng), khiến 2 số
    // dính liền thành 1 dòng khi đẩy nguyên văn lên Sheet (báo cáo thật 2026-09-03: "044360
    // 408888" nhìn như 1 số bị cắt thay vì rõ 2 số riêng). Tách theo MỌI khoảng trắng (số điện
    // thoại không có khoảng trắng bên trong 1 số, khác Date.toString() của DOB) rồi nối lại
    // bằng "\n" để Sheet hiển thị đúng 2 dòng riêng biệt.
    if (key === "phone" && typeof value === "string") {
      const formatted = value.split(/\s+/).filter(Boolean).join("\n");
      cells.push({ column: letterFor(index), value: formatted });
      continue;
    }
    // App lưu 0 cho năm không có tiền (Test Sheet, xoá ô tiền trên Sheet) — ghi ô TRỐNG thay vì
    // "0", nếu không mỗi lần app đẩy dòng xuống, cột Qualification/AE-AD mọi năm hiện 0 (báo
    // cáo thật 2026-09-24, dòng 199). Ghi "" (không bỏ qua) để xoá luôn số 0 cũ đã lỡ ghi.
    if (col?.type === "currency" && Number(value) === 0) {
      cells.push({ column: letterFor(index), value: "" });
      continue;
    }
    if (typeof value === "number") {
      cells.push({ column: letterFor(index), value });
      continue;
    }
    cells.push({ column: letterFor(index), value: String(value) });
  }

  return cells;
}

/** Ô "Tổng" mỗi năm (= Số tiền + Other Refund, khớp đúng công thức `=O+P` thật trên Sheet) —
 * Thêm 2026-08-16, ban đầu chỉ định áp dụng cho dòng MỚI (ô Tổng chắc chắn còn trống) — ĐẢO
 * LẠI cùng ngày theo yêu cầu rõ ràng "ghi đè công thức Tổng... đến google sheet": giờ áp dụng
 * cho MỌI dòng (kể cả dòng có sẵn đã có công thức `=O+P` thật), ghi giá trị số RAW nên sẽ XOÁ
 * MẤT công thức cũ tại ô đó nếu có — đây là hành vi được yêu cầu, không phải bug. */
export function buildCpaReviewYearTotalCells(record: CpaReviewRecord): CellWrite[] {
  const cells: CellWrite[] = [];
  const custom = record.custom;
  for (const year of CPA_REVIEW_YEARS) {
    const amount = custom[yearAmountKey(year)];
    const adjustment = custom[yearAdjustmentKey(year)];
    const total = (typeof amount === "number" ? amount : 0) + (typeof adjustment === "number" ? adjustment : 0);
    if (total <= 0) continue;
    cells.push({ column: letterFor(yearTotalColumnIndex(year)), value: total });
  }
  return cells;
}

/** Chỉ số cột 0-based ô "Ngày" (efile date) mỗi năm — Note gắn vào ĐÚNG ô này (Sheet thật
 * không có cột riêng nào cho ghi chú, xem deployment-database-sync.md mục 4.22 phần Note).
 * Dùng chung cho cả 2 chiều: App→Sheet (buildCpaReviewSheetNotes) và sinh Apps Script quét
 * Note định kỳ (yearNoteColumnsForAppsScript trong /api/config/cpa-review-sheet/route.ts). */
export function yearNoteColumnIndex(year: string): number {
  return CPA_REVIEW_KEY_TO_SHEET_COLUMN[yearEfileDateKey(year)];
}

/** Danh sách Note cần ghi/xoá lên Sheet cho 1 record — 1 phần tử mỗi năm (kể cả rỗng, để
 * XOÁ note cũ nếu người dùng vừa xoá ghi chú trong app). Thêm 2026-08-14, yêu cầu "insert
 * note trên phần mềm... phải đồng bộ 2 chiều". */
export function buildCpaReviewSheetNotes(record: CpaReviewRecord): NoteWrite[] {
  const custom = record.custom;
  return CPA_REVIEW_YEARS.map((year) => ({
    columnIndex: yearNoteColumnIndex(year),
    note: typeof custom[yearNoteKey(year)] === "string" ? (custom[yearNoteKey(year)] as string) : "",
  }));
}

/** 1 thay đổi đọc được từ webhook Apps Script (Sheet -> App). */
export interface SheetCellChange {
  columnIndex: number;
  rawValue: string;
}

/** "MM/DD/YY", "MM/DD/YYYY" hoặc ISO "YYYY-MM-DD" -> ISO. null nếu không parse được/rỗng.
 * KHÔNG neo `$` cuối regex (khác bản đầu) — Apps Script onEdit's `e.value` cho 1 ô định dạng
 * ngày đôi khi kèm theo giờ ("8/15/2026 0:00:00") tuỳ định dạng số của ô, trước đây bị coi là
 * "không parse được" và ÂM THẦM bỏ qua toàn bộ thay đổi (không có lỗi nào hiện ra) — đây là
 * nguyên nhân thật gây ra báo cáo "đổi ngày trên Sheet nhưng app không cập nhật" (2026-08-15). */
function parseSheetDate(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(trimmed);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  // (\d{4}|\d{2}) — thử khớp 4 chữ số TRƯỚC (không phải \d{2} trước như trước đây): thiếu
  // `$` neo cuối (để còn cho phép có giờ theo sau) nghĩa là \d{2} sẽ khớp "20" trong "2026"
  // rồi dừng ngay (không backtrack) nếu đặt trước, ra sai năm "2020" thay vì "2026".
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})/.exec(trimmed);
  if (m) {
    const year = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${year}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  }
  // Chuỗi SỐ THUẦN (không có "/" hay "-") — Apps Script's `e.value` đôi khi trả về SERIAL
  // NUMBER thô của Google Sheets (số ngày kể từ 30/12/1899) thay vì chuỗi ngày đã định dạng,
  // gặp thật khi ô vừa được tính lại qua công thức/paste thay vì gõ tay trực tiếp (bug thật
  // gặp production 2026-08-15: "efileDate_2025" bị lưu thành "46250-01-01" — `new Date("46250")`
  // bị JS hiểu nhầm thành năm 46250 thay vì convert serial number, đúng ra là 16/08/2026).
  // PHẢI xử lý TRƯỚC fallback `new Date(trimmed)` bên dưới vì đó chính là nguồn gây lỗi.
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const serial = Number(trimmed);
    const ms = Date.UTC(1899, 11, 30) + serial * 86400000;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) {
      const y = d.getUTCFullYear();
      const mo = String(d.getUTCMonth() + 1).padStart(2, "0");
      const da = String(d.getUTCDate()).padStart(2, "0");
      return `${y}-${mo}-${da}`;
    }
    return null;
  }
  // Fallback cuối: chuỗi dạng Date.toString() ("Sat Aug 15 2026 00:00:00 GMT+0700 (...)"),
  // Apps Script trả đúng dạng này khi ô có định dạng số không phải "Date" thuần — Apps
  // Script chạy theo múi giờ RIÊNG của project (Script's time zone, ở đây là múi giờ Việt
  // Nam, khác server Vercel luôn chạy UTC). Bug thật gặp production 2026-09-02: bản trước
  // dùng `new Date(trimmed).getFullYear()/getMonth()/getDate()` với ý định "lấy giờ LOCAL
  // để tránh lệch múi giờ" — nhưng trên Vercel, "local" của Node CHÍNH LÀ UTC (không phải
  // giờ Việt Nam), nên `new Date(...)` trước tiên quy đổi chuỗi (đã có sẵn offset GMT+07:00
  // nhúng trong chuỗi) thành 1 thời điểm UTC tuyệt đối, RỒI lấy lại ngày/tháng/năm theo UTC
  // đó — với ngày đầu ngày Việt Nam (00:00 GMT+7 = 17:00 UTC hôm TRƯỚC), kết quả bị lùi lại
  // đúng 1 ngày (Sheet "09/01/26" ra app "08/31/26"). Sửa triệt để: đọc thẳng ngày/tháng/năm
  // in ra TRONG chuỗi (`"<Thứ> <Tháng> <Ngày> <Năm> ..."`) bằng regex, không quy đổi qua bất
  // kỳ múi giờ nào — chuỗi ngày Date.toString() luôn in đúng lịch mà Apps Script "thấy" được,
  // bất kể server chạy múi giờ gì.
  const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const toStringMatch = /^\w{3}\s+(\w{3})\s+(\d{1,2})\s+(\d{4})/.exec(trimmed);
  if (toStringMatch) {
    const monthIndex = MONTH_ABBR.indexOf(toStringMatch[1]);
    if (monthIndex >= 0) {
      const day = toStringMatch[2].padStart(2, "0");
      return `${toStringMatch[3]}-${String(monthIndex + 1).padStart(2, "0")}-${day}`;
    }
  }
  return null;
}

function parseSheetAmount(raw: string): number | null {
  const cleaned = raw.replace(/[$,\s]/g, "");
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/** Diễn giải 1 thay đổi từ Sheet thành { key, value } ghi vào `custom` — null nếu cột
 * không quản lý (ngoài A-AH) hoặc giá trị không parse được (bỏ qua, không ghi rác). Cột
 * Processor/Agent trả `key` là `processorUserId`/`agentUserId`, value là USER ID đã tra
 * qua `nameToUserId` (null nếu tên trong Sheet chưa được Admin ánh xạ — bỏ qua). */
export function sheetChangeToPatch(
  change: SheetCellChange,
  nameToUserId: Record<string, string>,
  /** Cùng crmSourceOptions động ở buildCpaReviewSheetCells — dùng để khớp NGƯỢC nhãn Sheet
   * gửi lên (Sheet→App) về đúng id hiện tại của cột Status. */
  crmSourceOptions: SelectOption[]
): { key: string; value: string | number } | null {
  const key = CPA_REVIEW_SHEET_COLUMN_MAP[change.columnIndex];
  if (!key) return null;
  const raw = change.rawValue.trim();

  // Ô vừa bị XOÁ TRẮNG trên Sheet — trước đây mọi nhánh bên dưới coi "" là "không parse
  // được" -> trả null -> webhook bỏ qua toàn bộ thay đổi, khiến xoá Status (hay Processor/
  // Agent/ngày/số tiền) trên Sheet KHÔNG BAO GIỜ đồng bộ xuống app (bug thật gặp production
  // 2026-08-16, "để trống Status trên Sheet nhưng CPA Review vẫn giữ nguyên"). Tách rõ 2
  // trường hợp: rỗng = Ý ĐỊNH xoá (luôn áp dụng), có giá trị nhưng không khớp được gì mới là
  // "không parse được" (giữ nguyên hành vi bỏ qua + log cảnh báo cũ).
  if (!raw) {
    if (key === "processorUserId" || key === "agentUserId") return { key, value: "" };
    const col = COLUMN_BY_KEY.get(key);
    if (col?.type === "currency") return { key, value: 0 };
    return { key, value: "" };
  }

  if (key === "processorUserId" || key === "agentUserId") {
    const userId = nameToUserId[raw];
    if (!userId) return null;
    return { key, value: userId };
  }

  // "dob" kiểu "text" (không phải "date") vì 1 ô có thể chứa 2 ngày sinh (Taxpayer + Spouse)
  // cách nhau bằng dấu xuống dòng — nhưng vì thế KHÔNG đi qua nhánh parseSheetDate ở dưới, nên
  // khi Sheet trả nguyên chuỗi Date.toString() (ô có định dạng Date thuần, gặp thật 2026-09-03:
  // "Thu Apr 16 1998 00:00:00 GMT+0700 (Indochina Time)") thì chuỗi thô đó bị lưu y nguyên,
  // hiển thị xấu ở app (EditableCell chỉ nhận ISO/MM-DD-YYYY, không tự parse được dạng này).
  // CHỈ tách theo "\n" (KHÔNG tách theo mọi khoảng trắng — Date.toString() tự nó CHỨA nhiều
  // khoảng trắng bên trong, tách theo \s+ sẽ băm vụn 1 giá trị thành nhiều mảnh rác), parse
  // TỪNG DÒNG qua parseSheetDate (đã xử lý sẵn cả serial number lẫn Date.toString()), rồi nối
  // lại bằng "\n" — dòng nào không parse được vẫn giữ nguyên văn (không mất dữ liệu).
  if (key === "dob") {
    const lines = raw.split("\n").filter((l) => l.trim());
    const formatted = lines.map((l) => parseSheetDate(l.trim()) ?? l.trim()).join("\n");
    return { key, value: formatted };
  }

  const col = COLUMN_BY_KEY.get(key);
  if (col?.type === "date") {
    // Nếu parse được thành ngày thật -> lưu ISO. Không parse được (vd "N/A"/"NA", giá trị
    // đặt chỗ RẤT PHỔ BIẾN thật ở cột FC Date/Processing Date/EL Date trên Sheet thật) -> vẫn
    // lưu NGUYÊN VĂN thay vì trả null/bỏ qua (sửa 2026-09-03, bug thật báo production: dán dữ
    // liệu "N/A" vào FC Date không bao giờ lên app vì trước đây coi "không phải ngày hợp lệ"
    // là tín hiệu bỏ qua toàn bộ ô, đúng nguyên tắc "không được mất dữ liệu khi đồng bộ Sheet"
    // đã áp dụng cho mọi cột khác — cột "date" không nên là ngoại lệ).
    const iso = parseSheetDate(raw);
    return { key, value: iso ?? raw };
  }
  if (col?.type === "currency") {
    const amount = parseSheetAmount(raw);
    return amount === null ? null : { key, value: amount };
  }
  if (col?.type === "select") {
    const options = key.startsWith("status_") ? CPA_REVIEW_STATUS_OPTIONS : crmSourceOptions;
    const opt = options.find((o) => o.label.toLowerCase() === raw.toLowerCase());
    return opt ? { key, value: opt.id } : null;
  }
  return { key, value: raw };
}
