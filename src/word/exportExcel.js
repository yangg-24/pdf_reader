const SHEET_NAME = 'Từ vựng';
const XLSX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const COLUMNS = [
  { header: 'STT', width: 8 },
  { header: 'Từ', width: 24 },
  { header: 'Nghĩa', width: 30 },
  { header: 'Trang', width: 10 },
  { header: 'Câu ngữ cảnh', width: 52 },
  { header: 'File PDF', width: 26 },
  { header: 'Ngày thêm', width: 20 },
];

// Làm sạch tên file PDF để gắn vào tên file Excel, bỏ ký tự không hợp lệ
function sanitizePdfBaseName(docName) {
  const withoutExtension = String(docName ?? '')
    .normalize('NFC')
    .replace(/\.pdf$/i, '');

  const cleaned = withoutExtension
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);

  return cleaned || 'tai-lieu';
}

function formatDateYyyyMmDd(date = new Date()) {
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}${month}${day}`;
}

function formatDateTime(timestamp) {
  const date = new Date(timestamp || Date.now());
  if (Number.isNaN(date.getTime())) {
    return '';
  }

  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = String(date.getFullYear());
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${day}/${month}/${year} ${hours}:${minutes}`;
}

function buildExportFileName(docName) {
  const safeName = sanitizePdfBaseName(docName);
  const datePart = formatDateYyyyMmDd(new Date());
  return `tu-vung-${safeName}-${datePart}.xlsx`;
}

// Gán giá trị dạng chuỗi thuần (@) để Excel không tự diễn giải thành công thức hay số
function setTextCell(cell, value, { wrapText = false } = {}) {
  cell.value = String(value ?? '');
  cell.numFmt = '@';
  cell.alignment = {
    vertical: 'top',
    wrapText,
  };
}

// Nạp động exceljs khi người dùng bấm "Xuất Excel" để không tăng kích thước tải ban đầu
async function loadWorkbookConstructor() {
  const excelModule = await import('exceljs');
  const ExcelJS = excelModule.default ?? excelModule.ExcelJS ?? excelModule;
  const Workbook = ExcelJS?.Workbook ?? excelModule?.Workbook;

  if (typeof Workbook !== 'function') {
    throw new Error('Không thể khởi tạo thư viện ExcelJS.');
  }

  return Workbook;
}

function triggerBlobDownload(blob, fileName) {
  const objectUrl = URL.createObjectURL(blob);
  const linkEl = document.createElement('a');
  linkEl.href = objectUrl;
  linkEl.download = fileName;
  linkEl.hidden = true;

  document.body.append(linkEl);
  linkEl.click();
  linkEl.remove();

  setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 1000);
}

// Xuất danh sách từ của PDF đang mở ra file .xlsx
export async function exportWordsToExcel({ entries, docName }) {
  const Workbook = await loadWorkbookConstructor();

  const sortedEntries = [...entries].sort((a, b) => {
    if (a.page !== b.page) {
      return a.page - b.page;
    }
    return a.createdAt - b.createdAt;
  });

  const workbook = new Workbook();
  const worksheet = workbook.addWorksheet(SHEET_NAME, {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  worksheet.columns = COLUMNS.map((col) => ({
    header: col.header,
    width: col.width,
  }));

  const headerRow = worksheet.getRow(1);
  headerRow.eachCell((cell, colNumber) => {
    setTextCell(cell, COLUMNS[colNumber - 1]?.header ?? cell.value);
    cell.font = { bold: true };
  });

  sortedEntries.forEach((entry, index) => {
    const row = worksheet.addRow([]);
    const rowValues = [
      String(index + 1),
      String(entry.text ?? ''),
      String(entry.meaning ?? ''),
      String(entry.page ?? ''),
      String(entry.context ?? ''),
      String(entry.docName || docName || ''),
      formatDateTime(entry.createdAt),
    ];

    rowValues.forEach((value, colIndex) => {
      const cell = row.getCell(colIndex + 1);
      // Cột 5 là "Câu ngữ cảnh" cần tự xuống dòng
      setTextCell(cell, value, { wrapText: colIndex === 4 });
    });
  });

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: XLSX_MIME_TYPE });
  const fileName = buildExportFileName(docName);
  triggerBlobDownload(blob, fileName);

  return fileName;
}
