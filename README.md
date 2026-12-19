# BlueVMS Mobile

PWA tiếng Việt cho CameraView Server trên Android và iOS. Chọn camera để xem MJPEG, chọn ngày để phát bản ghi MKV dưới dạng MP4 hoặc mở lại clip chuyển động. Thông báo Web Push mở đúng clip sau khi máy chủ lưu xong.

## Tích hợp

Kho này chứa phần mobile. Cần mã nguồn CameraView Server tương thích (.NET 10 Windows) và FFmpeg có libx264, AAC. Sao chép Server/Mobile, Mobile.cs, MobileTimeline.cs Push.cs và DisplayRoutes.cs vào thư mục Server tương ứng. Đặt CameraLabels.cs cạnh Ptz.cs ở thư mục gốc. Từ thư mục gốc CameraView, áp dụng các thay đổi tích hợp trong integration.patch bằng git apply. Nếu bản server đã tích hợp mobile thì bỏ qua bước này.

Chạy `dotnet build Server/CameraView.Server.csproj -c Release` và cập nhật dịch vụ trong thời gian bảo trì. Giao diện được nhúng trong DLL. Hỗ trợ tối đa hai lượt chuyển mã đồng thời. Cần Ptz.cs của CameraView ở thư mục gốc. PTZ dành cho quản trị viên. Clip MP4 hỗ trợ tua.

## Cài trên điện thoại

1. Cấu hình HTTPS với tên miền và chứng chỉ điện thoại tin cậy. Có thể dùng reverse proxy nội bộ tới cổng 7443, xác thực chứng chỉ upstream, giữ nguyên Host, chuyển tiếp /mobile/ và tắt bộ đệm MJPEG. Chứng chỉ mặc định tự ký của server chưa đủ cho Web Push. Dùng LAN hoặc VPN.
2. Mở `https://ten-may-chu/mobile/`. Trên Android chọn cài ứng dụng trong Chrome. Trên iPhone dùng Safari → Chia sẻ → Thêm vào màn hình chính, sau đó mở từ biểu tượng.
3. Bật lưu clip và nguồn sự kiện trên server. Cấp cả quyền xem và nhận cảnh báo. Đăng nhập rồi chọn Sự kiện → Bật thông báo. Máy chủ cần kết nối ra dịch vụ push qua HTTPS.
4. Tạo chuyển động thử khi đã đóng ứng dụng. Chạm thông báo và đối chiếu camera, thời gian với lịch sử. Sau 12 giờ hoặc khi cấu hình đổi, đăng nhập lại để xem clip.

Giữ dữ liệu Runtime, khóa và cấu hình camera ngoài Git. GitHub Pages không cung cấp API của CameraView.

## Xem lại và cắt MP4

Chọn camera → Xem lại → ngày ghi hình. Kéo vạch thời gian hoặc chạm vùng xanh để phát. Dùng + và − để đổi tỷ lệ. Chế độ tự động đặt dòng thời gian dọc khi cửa sổ nằm ngang và rộng từ 640 px, ngang trong các trường hợp khác. Lựa chọn thủ công được lưu trên thiết bị.

Chọn giờ bắt đầu theo đồng hồ máy chủ và nhập từ 1 đến 60 phút. Bấm Tải MP4 khi đã có đủ bản ghi liên tục. Máy chủ ghép các đoạn MKV đã đóng, kể cả qua nửa đêm. Trình duyệt nhận toàn bộ tệp trước khi lưu. Nên chọn đoạn ngắn nếu bộ nhớ điện thoại hạn chế.

Nếu đã tích hợp bản trước, cập nhật các tệp mobile, thêm MobileTimeline.cs và kiểm tra Server/CameraView.Server.csproj có Compile Include="../Ptz.cs". Biên dịch lại dịch vụ. Chạy `node tests/mobile-notification.cjs` để kiểm tra giao diện mô phỏng.

## StayView

Đăng nhập quản trị, sắp xếp trang lưới trực tiếp, mở StayView, đặt tên và tạo link. Dán nguyên link gồm #stay= vào URL của hồ sơ StayView, tắt Auto Login. Link cho phép xem trang lưới đã chọn trong 30 ngày (mặc định) hoặc vĩnh viễn tùy lựa chọn khi tạo. Link vĩnh viễn không hết hạn theo thời gian, vẫn phụ thuộc vào quyền quản trị và phiên bản cấu hình máy chủ. Giữ bí mật link và thu hồi trong mục StayView khi cần. Khi đổi bố cục hãy tạo link mới. Nếu địa chỉ là localhost thì mở trên cùng máy đang chạy trình xem.

Nhấp chuột phải vào camera để sửa tên hiển thị. Tên được lưu theo tài khoản Windows chạy trình xem hoặc máy chủ và giữ nguyên thư mục ghi hình.
