const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const env = require('../config/env');
const {
  User,
  BookTitle,
  BookCopy,
  LoanTicket,
  LoanItem,
  FineLedger,
  DigitalDocument,
  DocumentChunk,
} = require('../models');
const { buildDeterministicEmbedding } = require('../shared/services/aiProvider.service');
const {
  syncBookTitleCounts,
  recalculateUserUnpaidFines,
} = require('../modules/m1-loans/m1.helpers');
const {
  inferFacultyFromCategory,
  inferBookTypeFromTitle,
} = require('../shared/utils/academicTaxonomy');

const UTE_BOOK_SPECS = [
  // --- Khoa Điện – Điện tử (6) ---
  {
    isbn: '9786040007018',
    title: 'Giáo trình Điều khiển Logic Khả trình PLC Siemens S7-1200/1500 & SCADA',
    authors: ['PGS.TS. Trương Đình Nhơn', 'TS. Nguyễn Minh Tâm'],
    publisher: 'NXB Đại học Quốc gia TP.HCM',
    publishYear: 2025,
    faculty: 'Khoa Điện – Điện tử',
    category: 'Điều khiển & Tự động hóa',
    bookType: 'TEXTBOOK',
    coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/07-DienDienTu/ute-9786040007018.jpg',
    keywords: ['PLC', 'Siemens S7-1200', 'TIA Portal', 'SCADA', 'Tự động hóa', 'Profinet'],
    description: 'Cấu trúc phần cứng PLC S7-1200/1500, lập trình Ladder/FBD/SCL, điều khiển PID và giám sát SCADA công nghiệp.',
    defaultShelfLocation: { floor: 2, zone: 'Khu Điện – Tự động hóa', rack: 'Kệ G1', shelf: 'Ngăn 1' },
    copyCount: 4,
    borrowCount: 38,
    price: 195000,
  },
  {
    isbn: '9786040007025',
    title: 'Hướng dẫn Thí nghiệm Tự động hóa Công nghiệp & Truyền thông Profinet',
    authors: ['ThS. Lê Quang Huy', 'KS. Võ Thanh Tùng'],
    publisher: 'NXB Bách Khoa',
    publishYear: 2025,
    faculty: 'Khoa Điện – Điện tử',
    category: 'Điều khiển & Tự động hóa',
    bookType: 'LAB_MANUAL',
    coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/07-DienDienTu/ute-9786040007025.jpg',
    keywords: ['Thí nghiệm PLC', 'Thực hành Tự động hóa', 'Profinet', 'Biến tần', 'HMI'],
    description: 'Tài liệu hướng dẫn thực hành đấu nối ngõ vào/ra công nghiệp, lập trình tuần tự GRAFCET và mạng truyền thông Profinet.',
    defaultShelfLocation: { floor: 2, zone: 'Khu Điện – Tự động hóa', rack: 'Kệ G1', shelf: 'Ngăn 2' },
    copyCount: 4,
    borrowCount: 34,
    price: 140000,
  },
  {
    isbn: '9786040007032',
    title: 'Lý thuyết Điều khiển Tự động Hiện đại & Bộ điều khiển PID – Mờ (Fuzzy)',
    authors: ['PGS.TS. Nguyễn Thị Phương Hà'],
    publisher: 'NXB Đại học Quốc gia TP.HCM',
    publishYear: 2024,
    faculty: 'Khoa Điện – Điện tử',
    category: 'Điều khiển & Tự động hóa',
    bookType: 'TEXTBOOK',
    coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/07-DienDienTu/ute-9786040007032.jpg',
    keywords: ['Điều khiển tự động', 'Hàm truyền', 'Bode', 'Nyquist', 'PID', 'Fuzzy Logic'],
    description: 'Mô hình toán học hệ thống tuyến tính, xét ổn định Routh-Hurwitz, quỹ đạo nghiệm số, không gian trạng thái và điều khiển mờ.',
    defaultShelfLocation: { floor: 2, zone: 'Khu Điện – Tự động hóa', rack: 'Kệ G1', shelf: 'Ngăn 3' },
    copyCount: 3,
    borrowCount: 29,
    price: 180000,
  },
  {
    isbn: '9786040007049',
    title: 'Vi điều khiển ARM Cortex-M (STM32) & Hệ thống Nhúng Thời gian thực',
    authors: ['TS. Phạm Quang Vinh', 'ThS. Đặng Hoàng Long'],
    publisher: 'NXB Khoa học và Kỹ thuật',
    publishYear: 2025,
    faculty: 'Khoa Điện – Điện tử',
    category: 'Kỹ thuật Điện tử & Viễn thông',
    bookType: 'TEXTBOOK',
    coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/07-DienDienTu/ute-9786040007049.jpg',
    keywords: ['STM32', 'ARM Cortex-M', 'FreeRTOS', 'Embedded Systems', 'UART', 'CAN Bus'],
    description: 'Kiến trúc vi điều khiển ARM Cortex-M, ngoại vi Timer/PWM/ADC/DMA, giao tiếp SPI/I2C/CAN và lập trình hệ điều hành thời gian thực FreeRTOS.',
    defaultShelfLocation: { floor: 2, zone: 'Khu Điện – Tự động hóa', rack: 'Kệ G2', shelf: 'Ngăn 1' },
    copyCount: 4,
    borrowCount: 41,
    price: 210000,
  },
  {
    isbn: '9786040007056',
    title: 'Thực hành Điện tử Công suất, Nghịch lưu & Biến tần Công nghiệp',
    authors: ['TS. Trần Văn Thành'],
    publisher: 'NXB Giáo dục',
    publishYear: 2024,
    faculty: 'Khoa Điện – Điện tử',
    category: 'Kỹ thuật Điện tử & Viễn thông',
    bookType: 'LAB_MANUAL',
    coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/07-DienDienTu/ute-9786040007056.jpg',
    keywords: ['Điện tử công suất', 'IGBT', 'MOSFET', 'Chỉnh lưu', 'Nghịch lưu PWM', 'Biến tần'],
    description: 'Bài thí nghiệm mạch chỉnh lưu có điều khiển Thyristor, bộ biến đổi xung áp DC-DC Buck/Boost và nghịch lưu cầu 3 pha SVPWM.',
    defaultShelfLocation: { floor: 2, zone: 'Khu Điện – Tự động hóa', rack: 'Kệ G2', shelf: 'Ngăn 2' },
    copyCount: 3,
    borrowCount: 22,
    price: 155000,
  },
  {
    isbn: '9786040007063',
    title: 'Sổ tay Thiết kế Vi mạch Số VLSI với Verilog HDL & FPGA',
    authors: ['PGS.TS. Hoàng Minh Sơn'],
    publisher: 'NXB Thông tin & Truyền thông',
    publishYear: 2025,
    faculty: 'Khoa Điện – Điện tử',
    category: 'Kỹ thuật Điện tử & Viễn thông',
    bookType: 'STANDARD',
    coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/07-DienDienTu/ute-9786040007063.jpg',
    keywords: ['VLSI', 'Verilog HDL', 'FPGA', 'ASIC', 'Thiết kế vi mạch', 'RTL'],
    description: 'Quy chuẩn thiết kế RTL bằng Verilog/SystemVerilog, phân tích Static Timing Analysis và tổng hợp mạch số trên FPGA.',
    defaultShelfLocation: { floor: 2, zone: 'Khu Điện – Tự động hóa', rack: 'Kệ G2', shelf: 'Ngăn 3' },
    copyCount: 3,
    borrowCount: 26,
    price: 225000,
  },

  // --- Khoa Cơ khí Chế tạo máy (6) ---
  {
    isbn: '9786040008015',
    title: 'Giáo trình Kỹ thuật Robot Công nghiệp: Động học, Động lực học & Quỹ đạo',
    authors: ['PGS.TS. Nguyễn Trường Thịnh', 'TS. Lê Hiếu Giang'],
    publisher: 'NXB Đại học Quốc gia TP.HCM',
    publishYear: 2025,
    faculty: 'Khoa Cơ khí Chế tạo máy',
    category: 'Cơ điện tử & Robot',
    bookType: 'TEXTBOOK',
    coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/08-CoKhiCheTao/ute-9786040008015.jpg',
    keywords: ['Robot công nghiệp', 'Denavit-Hartenberg', 'Động học ngược', 'Jacobian', 'Cơ điện tử'],
    description: 'Phân tích động học thuận/ngược Denavit-Hartenberg, ma trận vận tốc Jacobian, động lực học Euler-Lagrange và thiết kế quỹ đạo tay máy.',
    defaultShelfLocation: { floor: 3, zone: 'Khu Cơ khí & Robot', rack: 'Kệ H1', shelf: 'Ngăn 1' },
    copyCount: 4,
    borrowCount: 37,
    price: 205000,
  },
  {
    isbn: '9786040008022',
    title: 'Đồ án Thiết kế Hệ thống Cơ điện tử & Xe tự hành AGV Nhà máy Thông minh',
    authors: ['TS. Vũ Quang Huy', 'Nhóm Nghiên cứu Cơ điện tử UTE'],
    publisher: 'Thư viện Số HCMUTE',
    publishYear: 2026,
    faculty: 'Khoa Cơ khí Chế tạo máy',
    category: 'Cơ điện tử & Robot',
    bookType: 'THESIS',
    coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/08-CoKhiCheTao/ute-9786040008022.jpg',
    keywords: ['Đồ án tốt nghiệp', 'AGV', 'ROS2', 'SLAM LiDAR', 'Cơ điện tử', 'Smart Factory'],
    description: 'Đồ án thiết kế cơ khí khung gầm vi sai tải trọng 150kg, mạch điều khiển động cơ Servo BLDC và định vị bản đồ SLAM LiDAR trên ROS2.',
    defaultShelfLocation: { floor: 3, zone: 'Khu Cơ khí & Robot', rack: 'Kệ H1', shelf: 'Ngăn 2' },
    copyCount: 2,
    hasReferenceOnly: true,
    borrowCount: 28,
    price: 175000,
  },
  {
    isbn: '9786040008039',
    title: 'Bài giảng Truyền động Thủy lực – Khí nén & Điều khiển Điện khí nén',
    authors: ['ThS. Trần Quốc Hùng'],
    publisher: 'NXB Khoa học và Kỹ thuật',
    publishYear: 2024,
    faculty: 'Khoa Cơ khí Chế tạo máy',
    category: 'Cơ điện tử & Robot',
    bookType: 'LECTURE_NOTES',
    coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/08-CoKhiCheTao/ute-9786040008039.jpg',
    keywords: ['Thủy lực', 'Khí nén', 'Điện khí nén', 'Van đảo chiều', 'Xy lanh'],
    description: 'Nguyên lý bơm thủy lực, van phân phối đảo chiều 5/2, thiết kế mạch điều khiển tuần tự điện – khí nén trên phần mềm FluidSIM.',
    defaultShelfLocation: { floor: 3, zone: 'Khu Cơ khí & Robot', rack: 'Kệ H1', shelf: 'Ngăn 3' },
    copyCount: 3,
    borrowCount: 19,
    price: 145000,
  },
  {
    isbn: '9786040008046',
    title: 'Công nghệ Gia công CNC Đa trục & Lập trình CAD/CAM với Mastercam',
    authors: ['PGS.TS. Phạm Ngọc Tuấn', 'ThS. Nguyễn Văn Hòa'],
    publisher: 'NXB Bách Khoa',
    publishYear: 2025,
    faculty: 'Khoa Cơ khí Chế tạo máy',
    category: 'Công nghệ Chế tạo máy (CAD/CAM/CNC)',
    bookType: 'TEXTBOOK',
    coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/08-CoKhiCheTao/ute-9786040008046.jpg',
    keywords: ['CAD/CAM', 'CNC', 'G-Code', 'Mastercam', 'Phay 5 trục', 'Chế tạo máy'],
    description: 'Kỹ thuật lập trình G-Code tiện/phay CNC, tối ưu chiến lược chạy dao High-Speed Machining và hậu xử lý Post-Processor đa trục.',
    defaultShelfLocation: { floor: 3, zone: 'Khu Cơ khí & Robot', rack: 'Kệ H2', shelf: 'Ngăn 1' },
    copyCount: 4,
    borrowCount: 33,
    price: 190000,
  },
  {
    isbn: '9786040008053',
    title: 'Hướng dẫn Thực hành Dung sai Lắp ghép & Đo lường Cơ khí Chính xác',
    authors: ['TS. Đỗ Thành Nhân'],
    publisher: 'NXB Đại học Quốc gia TP.HCM',
    publishYear: 2024,
    faculty: 'Khoa Cơ khí Chế tạo máy',
    category: 'Công nghệ Chế tạo máy (CAD/CAM/CNC)',
    bookType: 'LAB_MANUAL',
    coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/08-CoKhiCheTao/ute-9786040008053.jpg',
    keywords: ['Dung sai', 'Đo lường cơ khí', 'Panme', 'CMM', 'Nhám bề mặt'],
    description: 'Thực hành đo kiểm kích thước hình học, sai lệch hình dáng vị trí, độ nhám bề mặt và vận hành máy đo tọa độ 3 chiều CMM.',
    defaultShelfLocation: { floor: 3, zone: 'Khu Cơ khí & Robot', rack: 'Kệ H2', shelf: 'Ngăn 2' },
    copyCount: 3,
    borrowCount: 21,
    price: 135000,
  },
  {
    isbn: '9786040008060',
    title: 'Sức bền Vật liệu & Phân tích Phần tử Hữu hạn (FEA) với ANSYS',
    authors: ['PGS.TS. Đỗ Kiến Quốc'],
    publisher: 'NXB Xây dựng',
    publishYear: 2023,
    faculty: 'Khoa Cơ khí Chế tạo máy',
    category: 'Công nghệ Chế tạo máy (CAD/CAM/CNC)',
    bookType: 'REFERENCE',
    coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/08-CoKhiCheTao/ute-9786040008060.jpg',
    keywords: ['Sức bền vật liệu', 'Ứng suất', 'Biến dạng', 'FEA', 'ANSYS'],
    description: 'Lý thuyết kéo nén, xoắn thuần túy, uốn ngang phẳng, thuyết bền Von-Mises và mô phỏng phần tử hữu hạn kết cấu cơ khí.',
    defaultShelfLocation: { floor: 3, zone: 'Khu Cơ khí & Robot', rack: 'Kệ H2', shelf: 'Ngăn 3' },
    copyCount: 3,
    borrowCount: 27,
    price: 185000,
  },

  // --- Khoa Cơ khí Động lực (4) ---
  {
    isbn: '9786040009012',
    title: 'Giáo trình Công nghệ Ô tô Điện (EV), Hybrid & Quản lý Pin BMS',
    authors: ['PGS.TS. Đỗ Văn Dũng', 'TS. Nguyễn Phụ Thượng Lưu'],
    publisher: 'NXB Đại học Quốc gia TP.HCM',
    publishYear: 2026,
    faculty: 'Khoa Cơ khí Động lực',
    category: 'Công nghệ Kỹ thuật Ô tô',
    bookType: 'TEXTBOOK',
    coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/09-CongNgheOTo/ute-9786040009012.jpg',
    keywords: ['Ô tô điện', 'EV', 'Hybrid', 'BMS', 'Pin Lithium-Ion', 'Động cơ PMSM'],
    description: 'Kiến trúc hệ truyền động ô tô thuần điện BEV và Hybrid, điều khiển động cơ PMSM, phanh tái sinh và hệ thống quản lý pin cao áp BMS.',
    defaultShelfLocation: { floor: 3, zone: 'Khu Công nghệ Ô tô', rack: 'Kệ K1', shelf: 'Ngăn 1' },
    copyCount: 4,
    borrowCount: 46,
    price: 220000,
  },
  {
    isbn: '9786040009029',
    title: 'Hướng dẫn Thực hành Chẩn đoán OBD-II & Điều khiển Động cơ Ô tô Điện tử',
    authors: ['TS. Lê Thanh Phúc', 'ThS. Huỳnh Quốc Việt'],
    publisher: 'NXB Giao thông Vận tải',
    publishYear: 2025,
    faculty: 'Khoa Cơ khí Động lực',
    category: 'Công nghệ Kỹ thuật Ô tô',
    bookType: 'LAB_MANUAL',
    coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/09-CongNgheOTo/ute-9786040009029.jpg',
    keywords: ['Chẩn đoán ô tô', 'OBD-II', 'ECU', 'CAN Bus Ô tô', 'Phun xăng điện tử'],
    description: 'Quy trình sử dụng máy chẩn đoán đọc mã lỗi DTC qua cổng OBD-II, đo xung cảm biến trục khuỷu/cam và kiểm tra vòi phun GDI/Common Rail.',
    defaultShelfLocation: { floor: 3, zone: 'Khu Công nghệ Ô tô', rack: 'Kệ K1', shelf: 'Ngăn 2' },
    copyCount: 3,
    borrowCount: 32,
    price: 165000,
  },
  {
    isbn: '9786040009036',
    title: 'Tiêu chuẩn Kiểm định Khí thải, An toàn Kỹ thuật & Hệ thống Phanh ABS/ESP',
    authors: ['TS. Trần Đình Quý'],
    publisher: 'NXB Giao thông Vận tải',
    publishYear: 2024,
    faculty: 'Khoa Cơ khí Động lực',
    category: 'Công nghệ Kỹ thuật Ô tô',
    bookType: 'STANDARD',
    coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/09-CongNgheOTo/ute-9786040009036.jpg',
    keywords: ['Tiêu chuẩn Euro 5', 'Đăng kiểm ô tô', 'ABS', 'ESP', 'An toàn kỹ thuật'],
    description: 'Quy chuẩn kiểm định an toàn kỹ thuật phương tiện cơ giới đường bộ, tiêu chuẩn khí thải Euro 5 và kiểm thử bệ phanh ABS/ESP.',
    defaultShelfLocation: { floor: 3, zone: 'Khu Công nghệ Ô tô', rack: 'Kệ K1', shelf: 'Ngăn 3' },
    copyCount: 3,
    borrowCount: 18,
    price: 160000,
  },
  {
    isbn: '9786040009043',
    title: 'Đồ án Mô phỏng Hệ thống Treo Chủ động & Khí động học Ô tô Du lịch',
    authors: ['ThS. Phan Minh Đức', 'Bộ môn Khung gầm Ô tô'],
    publisher: 'Thư viện Số HCMUTE',
    publishYear: 2025,
    faculty: 'Khoa Cơ khí Động lực',
    category: 'Công nghệ Kỹ thuật Ô tô',
    bookType: 'THESIS',
    coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/09-CongNgheOTo/ute-9786040009043.jpg',
    keywords: ['Hệ thống treo chủ động', 'Khí động học CFD', 'MATLAB Simulink', 'Đồ án Ô tô'],
    description: 'Mô hình hóa dao động 1/4 và toàn xe trên MATLAB/Simulink kết hợp mô phỏng CFD lực cản khí động học thân vỏ ô tô.',
    defaultShelfLocation: { floor: 3, zone: 'Khu Công nghệ Ô tô', rack: 'Kệ K2', shelf: 'Ngăn 1' },
    copyCount: 2,
    borrowCount: 16,
    price: 150000,
  },

  // --- Khoa Xây dựng (4) ---
  {
    isbn: '9786040010018',
    title: 'Giáo trình Kết cấu Bê tông Cốt thép theo Tiêu chuẩn TCVN 5574:2018',
    authors: ['GS.TS. Nguyễn Đình Cống', 'PGS.TS. Phan Quang Minh'],
    publisher: 'NXB Xây dựng',
    publishYear: 2024,
    faculty: 'Khoa Xây dựng',
    category: 'Kỹ thuật Xây dựng & BIM',
    bookType: 'TEXTBOOK',
    coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/10-XayDungBIM/ute-9786040010018.jpg',
    keywords: ['Bê tông cốt thép', 'TCVN 5574:2018', 'Kết cấu công trình', 'Dầm sàn', 'Cột chịu nén'],
    description: 'Tính toán và cấu tạo cấu kiện bê tông cốt thép chịu uốn, cắt, nén lệch tâm và sàn sườn toàn khối theo TCVN 5574:2018.',
    defaultShelfLocation: { floor: 3, zone: 'Khu Xây dựng & Kiến trúc', rack: 'Kệ L1', shelf: 'Ngăn 1' },
    copyCount: 3,
    borrowCount: 25,
    price: 195000,
  },
  {
    isbn: '9786040010025',
    title: 'Bài giảng Mô hình Thông tin Công trình (BIM) với Autodesk Revit & Navisworks',
    authors: ['TS. Nguyễn Văn Hiếu', 'ThS. KTS. Lê Hoàng Anh'],
    publisher: 'NXB Xây dựng',
    publishYear: 2025,
    faculty: 'Khoa Xây dựng',
    category: 'Kỹ thuật Xây dựng & BIM',
    bookType: 'LECTURE_NOTES',
    coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/10-XayDungBIM/ute-9786040010025.jpg',
    keywords: ['BIM', 'Autodesk Revit', 'Navisworks', 'ISO 19650', 'Clash Detection'],
    description: 'Quy trình triển khai BIM đa bộ môn Kiến trúc – Kết cấu – MEP, kiểm soát xung đột Clash Detection và bóc tách khối lượng 5D.',
    defaultShelfLocation: { floor: 3, zone: 'Khu Xây dựng & Kiến trúc', rack: 'Kệ L1', shelf: 'Ngăn 2' },
    copyCount: 3,
    borrowCount: 30,
    price: 185000,
  },
  {
    isbn: '9786040010032',
    title: 'Sổ tay Tiêu chuẩn Thiết kế Nền móng, Cơ học Đất & Công trình Ngầm',
    authors: ['PGS.TS. Châu Ngọc Ẩn'],
    publisher: 'NXB Đại học Quốc gia TP.HCM',
    publishYear: 2024,
    faculty: 'Khoa Xây dựng',
    category: 'Kỹ thuật Xây dựng & BIM',
    bookType: 'STANDARD',
    coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/10-XayDungBIM/ute-9786040010032.jpg',
    keywords: ['Cơ học đất', 'Nền móng', 'Móng cọc khoan nhồi', 'Tường vây', 'Địa kỹ thuật'],
    description: 'Tiêu chuẩn khảo sát địa chất, tính toán sức chịu tải móng nông, móng cọc ép, cọc khoan nhồi và ổn định hố đào sâu.',
    defaultShelfLocation: { floor: 3, zone: 'Khu Xây dựng & Kiến trúc', rack: 'Kệ L1', shelf: 'Ngăn 3' },
    copyCount: 3,
    borrowCount: 20,
    price: 175000,
  },
  {
    isbn: '9786040010049',
    title: 'Chuyên khảo Vật liệu Xây dựng Xanh & Kết cấu Thép Nhà cao tầng',
    authors: ['TS. Trần Tuấn Kiệt'],
    publisher: 'NXB Khoa học và Kỹ thuật',
    publishYear: 2025,
    faculty: 'Khoa Xây dựng',
    category: 'Kỹ thuật Xây dựng & BIM',
    bookType: 'RESEARCH_PAPER',
    coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/10-XayDungBIM/ute-9786040010049.jpg',
    keywords: ['Vật liệu xanh', 'Bê tông geopolymer', 'Kết cấu thép', 'Nhà cao tầng', 'Kháng chấn'],
    description: 'Nghiên cứu bê tông phát thải carbon thấp, kết cấu liên hợp thép – bê tông và phân tích động lực học nhà cao tầng chịu tải trọng động đất.',
    defaultShelfLocation: { floor: 3, zone: 'Khu Xây dựng & Kiến trúc', rack: 'Kệ L2', shelf: 'Ngăn 1' },
    copyCount: 2,
    borrowCount: 14,
    price: 200000,
  },

  // --- Khoa Kinh tế & Khoa Khoa học Ứng dụng (4) ---
  {
    isbn: '9786040011015',
    title: 'Giáo trình Quản trị Chuỗi cung ứng (Supply Chain) & Logistics Thông minh',
    authors: ['PGS.TS. Đoàn Thị Hồng Vân', 'TS. Kim Ngọc Đạt'],
    publisher: 'NXB Kinh tế TP.HCM',
    publishYear: 2025,
    faculty: 'Khoa Kinh tế',
    category: 'Quản lý Công nghiệp & Logistics',
    bookType: 'TEXTBOOK',
    coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/06-KinhTeQuanTri/ute-9786040011015.jpg',
    keywords: ['Supply Chain', 'Logistics', 'WMS', 'EOQ', 'Quản lý công nghiệp'],
    description: 'Hoạch định nhu cầu, tối ưu tồn kho EOQ/ROP, vận hành kho thông minh WMS và mạng lưới vận tải đa phương thức.',
    defaultShelfLocation: { floor: 3, zone: 'Khu Kinh tế', rack: 'Kệ F3', shelf: 'Ngăn 1' },
    copyCount: 4,
    borrowCount: 35,
    price: 175000,
  },
  {
    isbn: '9786040011022',
    title: 'Quản lý Sản xuất Tinh gọn (Lean Six Sigma) & Tối ưu Vận hành Nhà máy',
    authors: ['TS. Nguyễn Như Phong'],
    publisher: 'NXB Đại học Quốc gia TP.HCM',
    publishYear: 2024,
    faculty: 'Khoa Kinh tế',
    category: 'Quản lý Công nghiệp & Logistics',
    bookType: 'REFERENCE',
    coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/06-KinhTeQuanTri/ute-9786040011022.jpg',
    keywords: ['Lean Manufacturing', 'Six Sigma', 'Kaizen', '5S', 'DMAIC', 'Quản lý sản xuất'],
    description: 'Loại bỏ 7 lãng phí trong sản xuất theo Toyota Production System, sơ đồ chuỗi giá trị VSM và kiểm soát chất lượng thống kê SPC.',
    defaultShelfLocation: { floor: 3, zone: 'Khu Kinh tế', rack: 'Kệ F3', shelf: 'Ngăn 2' },
    copyCount: 3,
    borrowCount: 24,
    price: 165000,
  },
  {
    isbn: '9786040012012',
    title: 'Giáo trình Giải tích Kỹ thuật, Phương trình Vi phân & Biến đổi Laplace',
    authors: ['PGS.TS. Nguyễn Đình Trí', 'TS. Trần Việt Dũng'],
    publisher: 'NXB Giáo dục Việt Nam',
    publishYear: 2024,
    faculty: 'Khoa Khoa học Ứng dụng',
    category: 'Toán & Khoa học Ứng dụng',
    bookType: 'TEXTBOOK',
    coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/11-KhoaHocUngDung/ute-9786040012012.jpg',
    keywords: ['Toán cao cấp', 'Giải tích kỹ thuật', 'Phương trình vi phân', 'Laplace', 'Fourier'],
    description: 'Chuỗi Fourier, phép biến đổi Laplace, phương trình vi phân đạo hàm riêng và giải tích vector ứng dụng trong kỹ thuật điện – cơ khí.',
    defaultShelfLocation: { floor: 1, zone: 'Khu Khoa học Cơ bản', rack: 'Kệ M1', shelf: 'Ngăn 1' },
    copyCount: 4,
    borrowCount: 43,
    price: 145000,
  },
  {
    isbn: '9786040012029',
    title: 'Bài giảng Tiếng Anh Chuyên ngành Kỹ thuật & Viết Báo cáo Khoa học',
    authors: ['ThS. Nguyễn Thu Thủy', 'TS. Hoàng Văn Nam'],
    publisher: 'NXB Tổng hợp TP.HCM',
    publishYear: 2025,
    faculty: 'Khoa Khoa học Ứng dụng',
    category: 'Tiếng Anh Kỹ thuật',
    bookType: 'LECTURE_NOTES',
    coverUrl: 'https://ik.imagekit.io/adnrzihmpj/SmartLib/covers/11-KhoaHocUngDung/ute-9786040012029.jpg',
    keywords: ['Technical English', 'Tiếng Anh kỹ thuật', 'Academic Writing', 'Datasheet'],
    description: 'Thuật ngữ tiếng Anh kỹ thuật liên ngành CNTT – Điện – Cơ khí, kỹ năng đọc hiểu Datasheet và cấu trúc bài báo khoa học quốc tế.',
    defaultShelfLocation: { floor: 1, zone: 'Khu Khoa học Cơ bản', rack: 'Kệ M1', shelf: 'Ngăn 2' },
    copyCount: 4,
    borrowCount: 31,
    price: 130000,
  },
];

const UTE_PDF_DOCS = [
  {
    fileStorageKey: 'ute-plc-automation-lab.pdf',
    linkedIsbn: '9786040007025',
    title: 'Hướng dẫn Thí nghiệm Tự động hóa Công nghiệp & Truyền thông Profinet',
    authors: ['ThS. Lê Quang Huy', 'KS. Võ Thanh Tùng'],
    docType: 'LAB_MANUAL',
    faculty: 'Khoa Điện – Điện tử',
    category: 'Điều khiển & Tự động hóa',
    publishYear: 2025,
    publisher: 'NXB Bách Khoa',
    accessLevel: 'PUBLIC_PREVIEW',
    keywords: ['PLC S7-1200', 'TIA Portal', 'Profinet', 'SCADA', 'Thí nghiệm Tự động hóa'],
    description: 'Tài liệu hướng dẫn thí nghiệm đấu nối PLC S7-1200, lập trình tuần tự Timer/Counter và mạng truyền thông công nghiệp Profinet.',
    chapters: [
      {
        chapterIndex: 1,
        title: 'Bài 1: Cấu hình phần cứng PLC Siemens S7-1200 & TIA Portal',
        pdfPageStart: 2,
        pdfPageEnd: 2,
        printedPageLabel: '1',
        content:
          'Bài 1: Cấu hình phần cứng PLC Siemens S7-1200 & TIA Portal. Sinh viên nắm vững sơ đồ đấu dây ngõ vào số DI 24VDC Sink/Source, ngõ ra số DQ Relay/Transistor và đọc tín hiệu Analog 0-10V / 4-20mA trên CPU 1214C DC/DC/DC. Kiểm tra nguồn cấp 24VDC trước khi đóng aptomat; tuyệt đối không đấu nối trực tiếp tải công suất lớn vào chân DQ mà phải qua rơ-le trung gian. Thiết lập địa chỉ IP tĩnh 192.168.0.x và bật System and Clock Memory.',
      },
      {
        chapterIndex: 2,
        title: 'Bài 2: Lập trình Điều khiển Tuần tự & Bộ định thời Timer/Counter',
        pdfPageStart: 3,
        pdfPageEnd: 3,
        printedPageLabel: '2',
        content:
          'Bài 2: Lập trình Điều khiển Tuần tự & Bộ định thời Timer/Counter. Phân biệt rõ nguyên lý hoạt động của TON (On-Delay), TOF (Off-Delay) và TP (Pulse Timer) trong bài toán khởi động sao – tam giác động cơ không đồng bộ 3 pha. Thiết kế máy trạng thái tuần tự GRAFCET / SFC gồm S0 Khởi tạo, S1 Cấp phôi, S2 Ép nhiệt, S3 Đẩy sản phẩm đảm bảo khóa chéo an toàn.',
      },
      {
        chapterIndex: 3,
        title: 'Bài 3: Mạng Truyền thông Công nghiệp Profinet & Giao diện SCADA',
        pdfPageStart: 4,
        pdfPageEnd: 4,
        printedPageLabel: '3',
        content:
          'Bài 3: Mạng Truyền thông Công nghiệp Profinet & Giao diện SCADA. Giao thức I/O Controller và I/O Device trao đổi dữ liệu thời gian thực giữa hai trạm PLC S7-1200 và biến tần Sinamics G120 qua lệnh TSEND_C / TRCV_C. Thiết kế màn hình HMI WinCC Unified với Alarm Logging và Trend View giám sát lò nhiệt.',
      },
    ],
  },
  {
    fileStorageKey: 'ute-industrial-robotics.pdf',
    linkedIsbn: '9786040008015',
    title: 'Giáo trình Kỹ thuật Robot Công nghiệp: Động học, Động lực học & Quỹ đạo',
    authors: ['PGS.TS. Nguyễn Trường Thịnh', 'TS. Lê Hiếu Giang'],
    docType: 'TEXTBOOK',
    faculty: 'Khoa Cơ khí Chế tạo máy',
    category: 'Cơ điện tử & Robot',
    publishYear: 2025,
    publisher: 'NXB Đại học Quốc gia TP.HCM',
    accessLevel: 'STREAM_ONLY',
    keywords: ['Robot công nghiệp', 'Denavit-Hartenberg', 'Động học ngược', 'Jacobian'],
    description: 'Giáo trình chuẩn ngành Cơ điện tử về ma trận biến đổi thuần nhất D-H, động học ngược, Jacobian và quy hoạch quỹ đạo robot.',
    chapters: [
      {
        chapterIndex: 1,
        title: 'Chương 1: Ma trận Biến đổi Thuần nhất & Động học Thuận (Denavit-Hartenberg)',
        pdfPageStart: 2,
        pdfPageEnd: 2,
        printedPageLabel: '1',
        content:
          'Chương 1: Ma trận Biến đổi Thuần nhất & Động học Thuận Denavit-Hartenberg. Phân loại tay máy nối tiếp 6 bậc tự do (6-DOF Articulated), tay máy SCARA và robot song song Delta. Quy tắc đặt hệ trục tọa độ Denavit-Hartenberg (D-H) xác định bốn tham số khớp (chiều dài khâu a_i, góc xoắn alpha_i, độ lệch khâu d_i và góc khớp theta_i) để xây dựng ma trận chuyển vị tổng.',
      },
      {
        chapterIndex: 2,
        title: 'Chương 2: Bài toán Động học Ngược & Ma trận vận tốc Jacobian',
        pdfPageStart: 3,
        pdfPageEnd: 3,
        printedPageLabel: '2',
        content:
          'Chương 2: Bài toán Động học Ngược & Ma trận vận tốc Jacobian. Giải động học ngược bằng phương pháp hình học tách khớp cổ tay cầu (Spherical Wrist) và lặp số Newton-Raphson. Phân tích ma trận Jacobian liên hệ vận tốc khớp với vận tốc khâu chấp hành cuối và điểm kỳ dị Singularity.',
      },
      {
        chapterIndex: 3,
        title: 'Chương 3: Quy hoạch Quỹ đạo Chuyển động & Động lực học Euler-Lagrange',
        pdfPageStart: 4,
        pdfPageEnd: 4,
        printedPageLabel: '3',
        content:
          'Chương 3: Quy hoạch Quỹ đạo Chuyển động & Động lực học Euler-Lagrange. Nội suy quỹ đạo đa thức bậc ba, bậc năm và biên dạng vận tốc hình thang LSPB. Phương trình động lực học Lagrange-Euler tính toán mô-men dẫn động Servo xét ma trận quán tính, lực ly tâm Coriolis và trọng trường.',
      },
    ],
  },
  {
    fileStorageKey: 'ute-ev-hybrid-bms.pdf',
    linkedIsbn: '9786040009012',
    title: 'Giáo trình Công nghệ Ô tô Điện (EV), Hybrid & Quản lý Pin BMS',
    authors: ['PGS.TS. Đỗ Văn Dũng', 'TS. Nguyễn Phụ Thượng Lưu'],
    docType: 'TEXTBOOK',
    faculty: 'Khoa Cơ khí Động lực',
    category: 'Công nghệ Kỹ thuật Ô tô',
    publishYear: 2026,
    publisher: 'NXB Đại học Quốc gia TP.HCM',
    accessLevel: 'PUBLIC_PREVIEW',
    keywords: ['Ô tô điện', 'EV', 'Hybrid', 'BMS', 'PMSM', 'Sạc nhanh CCS2'],
    description: 'Giáo trình chuyên ngành Công nghệ Kỹ thuật Ô tô về truyền động xe điện BEV/HEV, ước lượng SOC pin Lithium-Ion và chuẩn sạc CCS2.',
    chapters: [
      {
        chapterIndex: 1,
        title: 'Chương 1: Kiến trúc Hệ truyền lực Ô tô Điện (BEV) & Ô tô Lai (HEV/PHEV)',
        pdfPageStart: 2,
        pdfPageEnd: 2,
        printedPageLabel: '1',
        content:
          'Chương 1: Kiến trúc Hệ truyền lực Ô tô Điện BEV & Ô tô Lai HEV/PHEV. So sánh cấu hình Hybrid nối tiếp, Hybrid song song, Power-Split e-CVT và ô tô thuần điện dùng động cơ PMSM. Đặc tính mô-men xoắn cực đại không đổi ở tốc độ thấp và suy giảm từ thông Field Weakening ở tốc độ cao.',
      },
      {
        chapterIndex: 2,
        title: 'Chương 2: Công nghệ Pin Lithium-Ion & Hệ thống Quản lý Pin (BMS)',
        pdfPageStart: 3,
        pdfPageEnd: 3,
        printedPageLabel: '2',
        content:
          'Chương 2: Công nghệ Pin Lithium-Ion & Hệ thống Quản lý Pin BMS. So sánh pin LFP (LiFePO4) và NMC về điện áp danh định, mật độ năng lượng Wh/kg và an toàn nhiệt. BMS ước lượng trạng thái sạc SOC bằng bộ lọc Kalman mở rộng EKF, đánh giá độ chai pin SOH, cân bằng cell và giám sát cách điện cao áp.',
      },
      {
        chapterIndex: 3,
        title: 'Chương 3: Phanh Tái sinh Năng lượng & Tiêu chuẩn Trạm Sạc Nhanh CCS2',
        pdfPageStart: 4,
        pdfPageEnd: 4,
        printedPageLabel: '3',
        content:
          'Chương 3: Phanh Tái sinh Năng lượng & Tiêu chuẩn Trạm Sạc Nhanh CCS2. Phối hợp phanh tái sinh Regenerative Braking và phanh thủy lực EHB thu hồi động năng qua bộ biến đổi DC-AC hai chiều. Chuẩn sạc AC On-Board Charger OBC và sạc nhanh DC CCS2 theo giao thức ISO 15118.',
      },
    ],
  },
  {
    fileStorageKey: 'ute-agv-mechatronics-thesis.pdf',
    linkedIsbn: '9786040008022',
    title: 'Đồ án Thiết kế Hệ thống Cơ điện tử & Xe tự hành AGV Nhà máy Thông minh',
    authors: ['TS. Vũ Quang Huy', 'Nhóm Nghiên cứu Cơ điện tử UTE'],
    docType: 'THESIS',
    faculty: 'Khoa Cơ khí Chế tạo máy',
    category: 'Cơ điện tử & Robot',
    publishYear: 2026,
    publisher: 'Thư viện Số HCMUTE',
    accessLevel: 'STREAM_ONLY',
    keywords: ['AGV', 'ROS2', 'SLAM LiDAR', 'Đồ án Cơ điện tử'],
    description: 'Đồ án tốt nghiệp thiết kế khung gầm AGV 150kg, kết hợp cảm biến Encoder + IMU + LiDAR 2D và điều hướng tự động trên ROS2.',
    chapters: [
      {
        chapterIndex: 1,
        title: 'Chương 1: Tổng quan Thiết kế Cơ khí Khung gầm Vi sai & Bàn nâng AGV',
        pdfPageStart: 2,
        pdfPageEnd: 2,
        printedPageLabel: '1',
        content:
          'Chương 1: Thiết kế Cơ khí Khung gầm Vi sai & Bàn nâng AGV. Xe tự hành AGV tải trọng định mức 150 kg, vận tốc tối đa 1.2 m/s, dẫn động hai bánh vi sai độc lập. Kiểm nghiệm bền khung thép bằng phần tử hữu hạn FEA cho độ võng cực đại dưới 0.42 mm và hệ số an toàn 3.1.',
      },
      {
        chapterIndex: 2,
        title: 'Chương 2: Định vị Bản đồ SLAM LiDAR 2D & Điều hướng ROS2 Navigation',
        pdfPageStart: 3,
        pdfPageEnd: 3,
        printedPageLabel: '2',
        content:
          'Chương 2: Định vị Bản đồ SLAM LiDAR 2D & Điều hướng ROS2 Navigation. Tích hợp xung Encoder, IMU 9 trục và LiDAR 360 độ qua bộ lọc EKF xây dựng bản đồ lưới chiếm chỗ Occupancy Grid Map. Thuật toán tìm đường A* kết hợp tránh vật cản cục bộ DWA đạt sai số dừng trạm dưới ±10 mm.',
      },
    ],
  },
  {
    fileStorageKey: 'ute-bim-concrete-tcvn.pdf',
    linkedIsbn: '9786040010032',
    title: 'Sổ tay Tiêu chuẩn Kết cấu Bê tông Cốt thép TCVN 5574:2018 & Mô hình BIM',
    authors: ['GS.TS. Nguyễn Đình Cống', 'TS. Nguyễn Văn Hiếu'],
    docType: 'STANDARD',
    faculty: 'Khoa Xây dựng',
    category: 'Kỹ thuật Xây dựng & BIM',
    publishYear: 2025,
    publisher: 'NXB Xây dựng',
    accessLevel: 'STREAM_ONLY',
    keywords: ['TCVN 5574:2018', 'BIM', 'Revit', 'Navisworks', 'Kết cấu bê tông'],
    description: 'Sổ tay tra cứu tiêu chuẩn thiết kế bê tông cốt thép TCVN 5574:2018 kết hợp quy trình phối hợp BIM ISO 19650.',
    chapters: [
      {
        chapterIndex: 1,
        title: 'Phần 1: Nguyên lý Tính toán Trạng thái Giới hạn theo TCVN 5574:2018',
        pdfPageStart: 2,
        pdfPageEnd: 2,
        printedPageLabel: '1',
        content:
          'Phần 1: Tính toán Trạng thái Giới hạn theo TCVN 5574:2018. Phân cấp độ bền chịu nén bê tông B15 đến B60 và cốt thép CB300-V, CB400-V, CB500-V. Kiểm tra trạng thái giới hạn thứ nhất về độ bền chịu lực và trạng thái giới hạn thứ hai về bề rộng vết nứt và độ võng.',
      },
      {
        chapterIndex: 2,
        title: 'Phần 2: Phối hợp Mô hình Thông tin Công trình BIM (Revit – ETABS – Navisworks)',
        pdfPageStart: 3,
        pdfPageEnd: 3,
        printedPageLabel: '2',
        content:
          'Phần 2: Phối hợp Mô hình Thông tin Công trình BIM theo tiêu chuẩn ISO 19650 mức độ LOD 300 – LOD 400. Kiểm tra xung đột tự động Clash Detection trên Autodesk Navisworks giữa dầm bê tông dự ứng lực và ống gió HVAC trước khi xuất bản vẽ thi công.',
      },
    ],
  },
  {
    fileStorageKey: 'ute-supply-chain-logistics.pdf',
    linkedIsbn: '9786040011015',
    title: 'Giáo trình Quản trị Chuỗi cung ứng (Supply Chain) & Logistics Thông minh',
    authors: ['PGS.TS. Đoàn Thị Hồng Vân', 'TS. Kim Ngọc Đạt'],
    docType: 'TEXTBOOK',
    faculty: 'Khoa Kinh tế',
    category: 'Quản lý Công nghiệp & Logistics',
    publishYear: 2025,
    publisher: 'NXB Kinh tế TP.HCM',
    accessLevel: 'PUBLIC_PREVIEW',
    keywords: ['Supply Chain', 'Logistics', 'Bullwhip', 'EOQ', 'WMS'],
    description: 'Giáo trình quản trị chuỗi cung ứng, giải pháp giảm hiệu ứng Bullwhip, tối ưu tồn kho EOQ/ROP và quản lý kho thông minh WMS.',
    chapters: [
      {
        chapterIndex: 1,
        title: 'Chương 1: Cấu trúc Chuỗi cung ứng Toàn cầu & Hiệu ứng Cái roi da (Bullwhip)',
        pdfPageStart: 2,
        pdfPageEnd: 2,
        printedPageLabel: '1',
        content:
          'Chương 1: Cấu trúc Chuỗi cung ứng Toàn cầu & Hiệu ứng Bullwhip. Quản trị dòng vật chất, dòng thông tin và dòng tài chính từ nhà cung cấp đến khách hàng. Giải pháp triệt tiêu hiệu ứng Bullwhip bằng chia sẻ dữ liệu POS thời gian thực, dự báo hợp tác CPFR và tồn kho VMI.',
      },
      {
        chapterIndex: 2,
        title: 'Chương 2: Tối ưu Tồn kho EOQ, Kho hàng Thông minh WMS & Vận tải Đa phương thức',
        pdfPageStart: 3,
        pdfPageEnd: 3,
        printedPageLabel: '2',
        content:
          'Chương 2: Tối ưu Tồn kho EOQ, Kho hàng Thông minh WMS & Vận tải. Mô hình sản lượng đặt hàng kinh tế EOQ, điểm đặt hàng lại ROP và tồn kho an toàn Safety Stock. Ứng dụng RFID, hệ thống quản lý kho WMS và định tuyến giao hàng VRP.',
      },
    ],
  },
];

async function seedUteExpansion() {
  // 1) Backfill faculty & bookType on all existing BookTitles & DigitalDocuments
  const existingBooks = await BookTitle.find({}).select('_id title category faculty bookType').lean();
  let backfilledBooks = 0;
  for (const b of existingBooks) {
    const inferredFaculty = inferFacultyFromCategory(b.category, b.title);
    const inferredType = inferBookTypeFromTitle(b.title, b.bookType || 'TEXTBOOK');
    if (b.faculty !== inferredFaculty || !b.bookType || b.bookType === 'TEXTBOOK') {
      const nextFaculty = b.faculty && b.faculty !== 'Khoa Công nghệ Thông tin' ? b.faculty : inferredFaculty;
      const nextType = b.bookType && b.bookType !== 'TEXTBOOK' ? b.bookType : inferredType;
      if (nextFaculty !== b.faculty || nextType !== b.bookType) {
        await BookTitle.updateOne(
          { _id: b._id },
          { $set: { faculty: nextFaculty, bookType: nextType } }
        );
        backfilledBooks += 1;
      }
    }
  }

  const existingDocs = await DigitalDocument.find({}).select('_id title category faculty').lean();
  for (const d of existingDocs) {
    const inferredFaculty = inferFacultyFromCategory(d.category, d.title);
    if (!d.faculty || (d.faculty === 'Khoa Công nghệ Thông tin' && inferredFaculty !== 'Khoa Công nghệ Thông tin')) {
      await DigitalDocument.updateOne({ _id: d._id }, { $set: { faculty: inferredFaculty } });
    }
  }

  const { createdBooks, uteBookByIsbn } = await seedUteBooks();
  const createdDocs = await seedUteDocuments(uteBookByIsbn);
  console.log(
    `[Seed UTE] Backfilled ${backfilledBooks} existing books, added ${createdBooks} UTE BookTitles & ${createdDocs} UTE DigitalDocuments`
  );
  await seedRealisticViolations();
}

// Keep the sample catalog separate from sample loans, violations and PDFs.
async function seedUteBooks() {
  let copyIndex = 1;
  let createdBooks = 0;
  const uteBookByIsbn = new Map();

  for (const spec of UTE_BOOK_SPECS) {
    const embInput = [
      spec.title,
      spec.authors.join(' '),
      spec.faculty,
      spec.category,
      spec.keywords.join(' '),
      spec.description,
    ].join(' ');
    const embedding = buildDeterministicEmbedding(embInput);

    let book = await BookTitle.findOne({ isbn: spec.isbn });
    if (!book) {
      book = await BookTitle.create({
        isbn: spec.isbn,
        title: spec.title,
        authors: spec.authors,
        publisher: spec.publisher,
        publishYear: spec.publishYear,
        faculty: spec.faculty,
        category: spec.category,
        bookType: spec.bookType,
        coverUrl: spec.coverUrl,
        keywords: spec.keywords,
        description: spec.description,
        defaultShelfLocation: spec.defaultShelfLocation,
        totalCopies: 0,
        availableCopies: 0,
        borrowCount: spec.borrowCount || 20,
        demandMissCount: 0,
        embedding,
      });
      createdBooks += 1;
    } else {
      book.faculty = spec.faculty;
      book.category = spec.category;
      book.bookType = spec.bookType;
      book.coverUrl = spec.coverUrl;
      if (!book.embedding || book.embedding.length === 0) {
        book.embedding = embedding;
      }
      await book.save();
    }

    const existingCopies = await BookCopy.find({ bookTitleId: book._id }).lean();
    if (existingCopies.length === 0) {
      const count = spec.copyCount || 3;
      const toInsert = [];
      for (let i = 0; i < count; i += 1) {
        const copyCode = `UTE-2026-${String(copyIndex).padStart(4, '0')}`;
        copyIndex += 1;
        const isRefOnly = Boolean(spec.hasReferenceOnly && i === count - 1);
        toInsert.push({
          bookTitleId: book._id,
          copyCode,
          condition: i === 0 ? 'NEW' : 'GOOD',
          borrowType: isRefOnly ? 'REFERENCE_ONLY' : 'CIRCULATING',
          status: 'AVAILABLE',
          price: spec.price || 175000,
        });
      }
      await BookCopy.insertMany(toInsert);
    } else {
      copyIndex += existingCopies.length;
    }

    const allCopies = await BookCopy.find({ bookTitleId: book._id }).lean();
    book.totalCopies = allCopies.length;
    book.availableCopies = allCopies.filter(
      (c) => c.status === 'AVAILABLE' && c.borrowType === 'CIRCULATING'
    ).length;
    await book.save();

    uteBookByIsbn.set(spec.isbn, book);
  }

  return { createdBooks, uteBookByIsbn };
}

async function seedUteDocuments(uteBookByIsbn) {
  const uploader =
    (await User.findOne({ email: 'librarian@smartlib.edu.vn' }).lean()) ||
    (await User.findOne({ role: 'ADMIN' }).lean());

  let createdDocs = 0;
  for (const dSpec of UTE_PDF_DOCS) {
    const pdfPath = path.join(env.storagePdfsDir, dSpec.fileStorageKey);
    if (!fs.existsSync(pdfPath)) continue;

    const pdfBytes = fs.readFileSync(pdfPath);
    const sha256 = crypto.createHash('sha256').update(pdfBytes).digest('hex');
    const pageCount = dSpec.chapters.length + 1;
    const linkedBook = uteBookByIsbn.get(dSpec.linkedIsbn) || (await BookTitle.findOne({ isbn: dSpec.linkedIsbn }).lean());
    const docEmb = buildDeterministicEmbedding(
      [dSpec.title, dSpec.authors.join(' '), dSpec.faculty, dSpec.category, dSpec.keywords.join(' '), dSpec.description].join(' ')
    );

    let doc = await DigitalDocument.findOne({
      $or: [{ fileStorageKey: dSpec.fileStorageKey }, { fileHashSha256: sha256 }],
    });

    const chapterList = dSpec.chapters.map((ch) => ({
      chapterIndex: ch.chapterIndex,
      title: ch.title,
      pdfPageStart: ch.pdfPageStart,
      pdfPageEnd: ch.pdfPageEnd,
    }));

    if (!doc) {
      doc = await DigitalDocument.create({
        title: dSpec.title,
        authors: dSpec.authors,
        docType: dSpec.docType,
        faculty: dSpec.faculty,
        category: dSpec.category,
        publishYear: dSpec.publishYear,
        publisher: dSpec.publisher,
        isbn: dSpec.linkedIsbn,
        description: dSpec.description,
        keywords: dSpec.keywords,
        linkedBookTitleId: linkedBook ? linkedBook._id : null,
        fileStorageKey: dSpec.fileStorageKey,
        originalFileName: dSpec.fileStorageKey,
        fileSizeBytes: pdfBytes.length,
        fileHashSha256: sha256,
        pageCount,
        accessLevel: dSpec.accessLevel,
        previewPageLimit: 10,
        chapters: chapterList,
        ingestionStatus: 'READY',
        uploadedById: uploader?._id || null,
        embedding: docEmb,
      });
      createdDocs += 1;
    } else {
      doc.faculty = dSpec.faculty;
      doc.category = dSpec.category;
      doc.docType = dSpec.docType;
      doc.linkedBookTitleId = linkedBook ? linkedBook._id : doc.linkedBookTitleId;
      doc.fileSizeBytes = pdfBytes.length;
      doc.fileHashSha256 = sha256;
      doc.pageCount = pageCount;
      doc.chapters = chapterList;
      doc.ingestionStatus = 'READY';
      await doc.save();
    }

    const existingChunks = await DocumentChunk.countDocuments({ documentId: doc._id });
    if (existingChunks === 0) {
      const chunks = dSpec.chapters.map((ch, idx) => ({
        documentId: doc._id,
        chapterIndex: ch.chapterIndex,
        chunkIndex: idx,
        pdfPageStart: ch.pdfPageStart,
        pdfPageEnd: ch.pdfPageEnd,
        printedPageLabel: ch.printedPageLabel,
        content: ch.content,
        tokenEstimate: ch.content.split(/\s+/).length,
        embedding: buildDeterministicEmbedding(ch.content),
      }));
      await DocumentChunk.insertMany(chunks);
    }
  }

  return createdDocs;
}

async function seedRealisticViolations() {
  const markerPrefix = 'LT-SEED-VIOLATION-';
  const existingViolationTickets = await LoanTicket.countDocuments({
    ticketCode: { $regex: `^${markerPrefix}` },
  });
  if (existingViolationTickets >= 4) return;

  const [librarian, sv1, sv2, sv3, user4] = await Promise.all([
    User.findOne({ email: 'librarian@smartlib.edu.vn' }).lean(),
    User.findOne({ email: 'sv1@smartlib.edu.vn' }).lean(),
    User.findOne({ email: 'sv2@smartlib.edu.vn' }).lean(),
    User.findOne({ email: 'sv3@smartlib.edu.vn' }).lean(),
    User.findOne({ email: 'user4@smartlib.edu.vn' }).lean(),
  ]);
  if (!librarian || !sv1 || !sv2 || !sv3) return;

  const DAY = 86400000;
  const now = Date.now();

  // Fix earlier inconsistent DAMAGED/LOST fines whose LoanItem was still GOOD/RETURNED on borrowed copies
  await FineLedger.deleteMany({
    notes: {
      $in: [
        'Bìa sách bị rách nhẹ khi hoàn trả (50% giá bìa)',
        'Đền bù mất sách bản in (100% giá bìa)',
      ],
    },
  });

  const cases = [
    // 1) sv3: UNPAID LOST book (appears in Debtors, AdminUsers, POS, and BookCopy status=LOST)
    {
      ticketCode: `${markerPrefix}LOST-SV3`,
      user: sv3,
      isbn: '9786040007018', // PLC Siemens S7-1200/1500
      kind: 'LOST',
      fineStatus: 'UNPAID',
      paymentMethod: null,
      daysAgo: 6,
      notes: 'Sinh viên báo làm mất sách bản in — chờ đền bù 100% giá bìa',
    },
    // 2) sv2: UNPAID DAMAGED book (appears in Debtors, AdminUsers, POS, and BookCopy status=MAINTENANCE)
    {
      ticketCode: `${markerPrefix}DMG-SV2`,
      user: sv2,
      isbn: '9786040008046', // Gia công CNC Đa trục
      kind: 'DAMAGED',
      fineStatus: 'UNPAID',
      paymentMethod: null,
      daysAgo: 4,
      notes: 'Sách bị ướt và hư gáy khi hoàn trả — phạt 50% giá bìa',
    },
    // 3) sv1 (Demo Reader): PAID LOST book so Reader demo sees LOST in MyLoans without exceeding 50k unpaid cap
    {
      ticketCode: `${markerPrefix}LOST-SV1`,
      user: sv1,
      isbn: '9786040012012', // Giải tích Kỹ thuật & Biến đổi Laplace
      kind: 'LOST',
      fineStatus: 'PAID',
      paymentMethod: 'VIETQR_MOCK',
      daysAgo: 11,
      notes: 'Báo mất sách bản in — đã đền bù 100% giá bìa qua VietQR',
    },
    // 4) sv1 (Demo Reader): PAID DAMAGED book so Reader demo sees all 3 violation types in MyLoans
    {
      ticketCode: `${markerPrefix}DMG-SV1`,
      user: sv1,
      isbn: '9786040007025', // Thí nghiệm Tự động hóa Profinet
      kind: 'DAMAGED',
      fineStatus: 'PAID',
      paymentMethod: 'CASH',
      daysAgo: 15,
      notes: 'Rách trang phụ lục sơ đồ đấu dây — đã nộp phạt 50% giá bìa tại quầy',
    },
    // 5) user4: PAID LOST book
    ...(user4
      ? [
          {
            ticketCode: `${markerPrefix}LOST-U4`,
            user: user4,
            isbn: '9786040011015', // Supply Chain & Logistics
            kind: 'LOST',
            fineStatus: 'PAID',
            paymentMethod: 'VIETQR_MOCK',
            daysAgo: 9,
            notes: 'Đền bù mất sách bản in (100% giá bìa)',
          },
        ]
      : []),
  ];

  const touchedBookIds = new Set();
  const touchedUserIds = new Set();

  for (const c of cases) {
    const exists = await LoanTicket.findOne({ ticketCode: c.ticketCode }).lean();
    if (exists) continue;

    const book = await BookTitle.findOne({ isbn: c.isbn }).lean();
    if (!book) continue;

    const availCopy = await BookCopy.findOne({
      bookTitleId: book._id,
      status: 'AVAILABLE',
      borrowType: 'CIRCULATING',
    }).lean();
    if (!availCopy) continue;

    const borrowedAt = new Date(now - (c.daysAgo + 8) * DAY);
    const dueDate = new Date(borrowedAt.getTime() + 14 * DAY);
    const returnedAt = new Date(now - c.daysAgo * DAY);
    const isLost = c.kind === 'LOST';
    const price = Number(availCopy.price) || 160000;
    const fineAmount = isLost ? price : Math.round(price * 0.5);

    const ticket = await LoanTicket.create({
      ticketCode: c.ticketCode,
      borrowerId: c.user._id,
      issuedByLibrarianId: librarian._id,
      borrowedAt,
      totalItems: 1,
      notes: c.notes,
    });

    const loanItem = await LoanItem.create({
      ticketId: ticket._id,
      borrowerId: c.user._id,
      bookTitleId: book._id,
      bookCopyId: availCopy._id,
      borrowedAt,
      dueDate,
      returnedAt,
      returnedByLibrarianId: librarian._id,
      status: isLost ? 'LOST' : 'RETURNED',
      conditionOut: 'GOOD',
      conditionIn: isLost ? 'LOST' : 'DAMAGED',
    });

    await BookCopy.updateOne(
      { _id: availCopy._id },
      {
        $set: {
          status: isLost ? 'LOST' : 'MAINTENANCE',
          condition: isLost ? 'LOST' : 'DAMAGED',
          notes: c.notes,
        },
      }
    );

    await FineLedger.create({
      userId: c.user._id,
      loanItemId: loanItem._id,
      reason: c.kind,
      overdueDays: 0,
      amount: fineAmount,
      status: c.fineStatus,
      paymentMethod: c.paymentMethod,
      paidAt: c.fineStatus === 'PAID' ? returnedAt : null,
      processedById: librarian._id,
      notes: c.notes,
      createdAt: returnedAt,
    });

    touchedBookIds.add(String(book._id));
    touchedUserIds.add(String(c.user._id));
  }

  for (const bId of touchedBookIds) {
    await syncBookTitleCounts(bId);
  }
  const allReaders = [sv1, sv2, sv3, user4].filter(Boolean);
  for (const u of allReaders) {
    await recalculateUserUnpaidFines(u._id);
  }
  console.log(
    `[Seed UTE] Synced realistic LOST & DAMAGED violations across ${touchedBookIds.size} copies and ${touchedUserIds.size} users`
  );
}

module.exports = {
  seedUteExpansion,
  seedUteBooks,
};

