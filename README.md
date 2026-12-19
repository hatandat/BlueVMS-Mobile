# BlueVMS Mobile

PWA tiếng Việt cho CameraView Server trên Android và iOS. Chọn camera để xem MJPEG, chọn ngày để phát bản ghi MKV dưới dạng MP4 hoặc mở lại clip chuyển động. Thông báo Web Push mở đúng clip sau khi máy chủ lưu xong.

## Tích hợp

Kho này chứa phần mobile. Cần mã nguồn CameraView Server tương thích (.NET 10 Windows) và FFmpeg có libx264, AAC. Sao chép Server/Mobile, Mobile.cs và Push.cs vào thư mục Server tương ứng. Từ thư mục gốc CameraView, áp dụng các thay đổi tích hợp trong integration.patch bằng git apply. Nếu bản server đã tích hợp mobile thì bỏ qua bước này.

Chạy `dotnet build Server/CameraView.Server.csproj -c Release` và cập nhật dịch vụ trong thời gian bảo trì. Giao diện được nhúng trong DLL. Bản ghi phát từ đầu, tối đa hai lượt chuyển mã đồng thời. Clip MP4 hỗ trợ tua.

## Cài trên điện thoại

1. Cấu hình HTTPS với tên miền và chứng chỉ điện thoại tin cậy. Có thể dùng reverse proxy nội bộ tới cổng 7443, xác thực chứng chỉ upstream, giữ nguyên Host, chuyển tiếp /mobile/ và tắt bộ đệm MJPEG. Chứng chỉ mặc định tự ký của server chưa đủ cho Web Push. Dùng LAN hoặc VPN.
2. Mở `https://ten-may-chu/mobile/`. Trên Android chọn cài ứng dụng trong Chrome. Trên iPhone dùng Safari → Chia sẻ → Thêm vào màn hình chính, sau đó mở từ biểu tượng.
3. Bật lưu clip và nguồn sự kiện trên server. Cấp cả quyền xem và nhận cảnh báo. Đăng nhập rồi chọn Sự kiện → Bật thông báo. Máy chủ cần kết nối ra dịch vụ push qua HTTPS.
4. Tạo chuyển động thử khi đã đóng ứng dụng. Chạm thông báo và đối chiếu camera, thời gian với lịch sử. Sau 12 giờ hoặc khi cấu hình đổi, đăng nhập lại để xem clip.

Giữ dữ liệu Runtime, khóa và cấu hình camera ngoài Git. GitHub Pages không cung cấp API của CameraView.
