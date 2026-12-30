# Mượn tài liệu số trong SmartLib AI

## Quy tắc mặc định

- Khách được xem trang đầu của tài liệu họ có quyền xem. Bạn đọc đăng nhập xem trước tối đa hai trang, tra mục lục và có thể lưu vào tủ sách. Trang xem trước không thay đổi tiến độ đọc.
- Bạn đọc bấm **Mượn đọc 7 ngày** rồi xác nhận **Mượn và đọc**. Hệ thống kiểm tra quyền, hạn thẻ, số tài liệu đang mượn và số suất còn trống. Nếu đủ điều kiện, hệ thống mở toàn văn và trợ lý AI ngay. Thủ thư không phải duyệt từng yêu cầu.
- Mỗi người được mượn tối đa 3 tài liệu số cùng lúc, độc lập với sách giấy. Một ngày được tính bằng 24 giờ liên tục, kể cả ngày nghỉ. Hạn đọc không vượt quá hạn thẻ hoặc hạn mở tài liệu.
- Trong 24 giờ cuối, bạn đọc có thể bấm **Gia hạn** một lần để cộng tối đa 7 ngày từ hạn cũ. Hệ thống không tự gia hạn.
- **Trả sớm** hoặc hết hạn sẽ nhả suất ngay. Chỉ bạn đọc vừa kết thúc lượt mượn phải chờ 24 giờ để mượn lại chính tài liệu đó. Không tính phạt. Trang đọc, dấu trang và lịch sử AI được giữ cho lần mượn sau.
- Tài liệu của thư viện đã có sẵn áp dụng chính sách mặc định, không cần nhập lại. Tài liệu cá nhân giữ quyền truy cập riêng của chủ sở hữu.
- Trợ lý đọc sách yêu cầu quyền đọc toàn văn. Để đối chiếu, cần quyền đọc từng tài liệu đã chọn. SmartLib không đặt hạn mức AI theo ngày. Mỗi tài khoản xử lý một yêu cầu tạo nội dung cùng lúc, chặn gửi lại cùng yêu cầu đọc sách trong 2 giây và chặn quá 8 yêu cầu trong 10 giây. Hạn mức của nhà cung cấp AI vẫn áp dụng.

## Thử trên giao diện

1. Vào **Tài liệu số**, mở giáo trình Hệ điều hành. Kiểm tra số trang xem trước, thử chọn chương bắt đầu ở trang 7. Phần hỏi AI và đánh dấu chưa mở.
2. Mượn tài liệu, hỏi **PCB là gì?**, bấm trích dẫn trang 7 và đánh dấu. Vào **Mượn sách → Tài liệu số** để xem hạn và bấm **Đọc tiếp**.
3. Để thử tranh suất, thủ thư đặt **Số người mượn cùng lúc** là 1 cho tài liệu mẫu. Dùng bạn đọc phụ mở cùng tài liệu. Khi người đầu tiên trả, bạn đọc phụ có thể mượn ngay.
4. Quay lại tài khoản đầu, kiểm tra thời điểm mượn lại và lịch sử trong **Mượn sách → Tài liệu số**. Thử xem trang 2 lúc chờ. Sau khi mượn lại, trang 7 và dấu trang vẫn còn.
5. Để tập nhanh trên **kho thử riêng**, quản trị viên có thể tạm đặt cửa sổ gia hạn thành 168 giờ với lượt mượn 7 ngày và thời gian chờ mượn lại thành 0 giờ. Sau khi thử, đặt cả hai về 24 giờ. Không cần thay đổi đồng hồ máy.

## Quản lý

- **Quản trị viên → Chính sách Hệ thống** quản lý số tài liệu, số ngày, số lần gia hạn, thời gian được gia hạn và thời gian chờ.
- **Thủ thư → Tài liệu số → Chỉnh sửa** đặt thời hạn riêng và số suất cho từng tài liệu. Để trống thời hạn để dùng chính sách chung, để trống số suất để không giới hạn số người cùng mượn.
- Khi đổi chính sách số ngày mượn, các lượt đang mượn giữ hạn cũ. Khi rút ngắn hạn thẻ hoặc hạn mở tài liệu, lượt mượn cũng bị rút ngắn tương ứng. Gia hạn thẻ không tự mở lại một lượt mượn đã kết thúc.
