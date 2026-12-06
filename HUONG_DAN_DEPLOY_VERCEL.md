# HƯỚNG DẪN ĐƯA DỰ ÁN `dlbl-thuvienvanban` LÊN VERCEL (`*.vercel.app`)

Dự án này được thiết kế **đồng bộ hoàn toàn giao diện** với trang **`dlbl-theodoitonthat.vercel.app`** của Điện lực Bình Lục, tích hợp **khóa mật khẩu mã hóa AES-256-GCM** cho toàn bộ 3.280 văn bản điều hành PCNB.

## 1. Mật khẩu & Xem thử trên máy
- **Mật khẩu mặc định ban đầu**: `PCNB@2026`
- **Đổi mật khẩu mới**: Nhấp đúp **`DOI_MAT_KHAU.bat`** và nhập mật khẩu mới (hệ thống tự mã hóa lại tệp `data.enc`).
- **Xem thử trên máy trước khi đưa lên mạng**: Nhấp đúp **`CHAY_THU_LOCAL.bat`** → mở tại `http://localhost:8090`.

## 2. Cách đưa lên `dlbl-thuvienvanban.vercel.app` (2 cách)

### Cách A: Đẩy qua GitHub + Vercel (Giống hệt cách triển khai `dlbl-theodoitonthat.vercel.app`)
1. Tạo 1 repository **Private** mới trên GitHub tên là **`dlbl-thuvienvanban`**.
2. Tải (upload) các tệp trong thư mục `dlbl-thuvienvanban` lên GitHub (`index.html`, `data.enc`, `vercel.json`, `package.json`, `robots.txt`).
3. Vào trang **https://vercel.com/new** → chọn repo **`dlbl-thuvienvanban`** → để nguyên mặc định (Framework Preset: `Other`) → bấm **Deploy**.
4. Sau 15 giây, trang web hoạt động ngay tại: **`https://dlbl-thuvienvanban.vercel.app`**.

### Cách B: Dùng Vercel CLI trực tiếp từ máy tính (nếu đã cài Node.js)
```bash
cd "e:\DataPC\6. VĂN BẢN CỦA PKT-PCNB\dlbl-thuvienvanban"
npx vercel --prod
```

## 3. Cập nhật văn bản mới định kỳ
1. Xuất Excel mới từ D-Office → thả vào `HeThong_ThuVien_VanBan_PCNB\data\doffice_exports\` → chạy `CAP_NHAT_THU_VIEN.bat`.
2. Nhấp đúp **`DOI_MAT_KHAU.bat`** trong thư mục `dlbl-thuvienvanban` để tạo lại `data.enc`.
3. Đẩy tệp `data.enc` và `index.html` mới lên GitHub/Vercel → web tự động cập nhật sau vài giây.
