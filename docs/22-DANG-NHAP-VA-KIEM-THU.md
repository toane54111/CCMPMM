# 22. Đăng nhập trường và kiểm tra trước buổi báo cáo 31/12

## Trình bày trong một phút

> Sinh viên chọn Google trường. SmartLib kiểm tra tài khoản do trường cấp và tự tạo thẻ bạn đọc trong lần đăng nhập đầu tiên. Có thể đọc tài liệu chung, hỏi AI và dùng QR ngay. Việc cho mượn bản giấy vẫn phải qua thủ thư.

1. Mở [Đăng nhập sinh viên](http://localhost:5173/login). Địa chỉ hợp lệ có dạng 8 chữ số kèm `@student.hcmute.edu.vn`. Không dùng Gmail cá nhân hay tự điền khoa. Đường dẫn đăng ký cũ chuyển về đây.
2. Dùng tab độc lập mở [Bản demo](http://localhost:5173/login?demo=1), chọn **Quản trị viên → Quản lý Người dùng → Tra mã ngành K23**. Nhập ví dụ `23110999`. Đọc mã theo khóa 23, ngành 110, ba số cuối 999. Khoa 18 được điền mặc định. Chọn `23110FIE` để thấy khoa 09. Đóng bảng tra sau minh họa.
3. Khi dùng Google trường thật, vào **Hồ sơ cá nhân** kiểm tra MSSV, khoa, hạn thẻ và mở **Thẻ QR** ngay trong phiên đầu. Ngành 110 khóa 23 mặc định thuộc khoa 18. Nếu cần đổi, quản trị viên chọn **Cập nhật khoa** trên dòng người dùng Google, chọn chương trình hoặc khoa rồi **Lưu khoa**. Quyền đọc tài liệu theo khoa sẽ dùng giá trị đã lưu. Đăng nhập lại giữ nguyên chỉnh sửa.
4. Nếu không có mạng hoặc Google của trường từ chối, giới thiệu đây là bản mẫu rồi chọn **Bạn đọc** (23110001) ở cửa sổ A, **Bạn đọc phụ** (GV001 trên kho hiện tại) ở B, **Thủ thư** ở cửa sổ quầy. Không dùng chức năng nhân bản tab đã đăng nhập. Lấy QR mới ngay trước khi quét.
5. Không đổi đồng hồ máy, tạo lại kho hoặc dùng hồ sơ thật để minh họa phạt. Mở [kịch bản đã cập nhật](../demo/On-tap-SmartLib/01-Dan-vao-Gemini.txt) và [bản tập tương tác](../demo/On-tap-SmartLib/03-Tap-demo.html). Cảnh A03 trong video và phụ đề cũ dùng giao diện trước đợt sửa.

## Những điều thầy có thể hỏi

| Câu hỏi | Câu trả lời ngắn |
|---|---|
| Có email trường là được mượn sách luôn không? | Xác thực Google trường thành công là có thẻ bạn đọc ngay. Quầy vẫn kiểm tra QR, hạn thẻ, hạn mức, sách trễ và công nợ. Hệ thống chưa đồng bộ danh sách sinh viên đang học. |
| Vì sao không gửi thêm thư xác nhận? | Máy chủ kiểm tra bằng chứng đăng nhập do Google cấp. Một email xác nhận nữa cũng không chứng minh sinh viên còn theo học. Không xin đọc hộp thư hay lưu mật khẩu Google. |
| Có lấy khoa từ email được không? | SmartLib dùng MSSV để chọn khoa mặc định. Với 12 mã ngành K23 thuộc nhiều khoa, hệ thống ưu tiên khoa phụ trách chương trình chuẩn. Chương trình chuẩn và CLC của ngành 110 thuộc khoa 18, FIE thuộc 09 theo [thông báo theo chương trình, trang 10 và 12](https://fme.hcmute.edu.vn/Resources/Docs/SubDomain/fme/BI%E1%BB%82U%20M%E1%BA%AAU_FME/TH%C3%94NG%20B%C3%81O/2627.pdf). [Bảng tra K23](../backend/src/config/school2023.json) có 76 chương trình, 43 mã ngành, 14 đơn vị. Các khóa khác do quản trị viên đối chiếu trực tiếp. |
| Đổi tài khoản hoặc trùng MSSV thì sao? | Liên kết định danh Google ổn định với đúng hồ sơ. Trùng tên, sai email, trùng mã của người khác hoặc trùng tài khoản nhân viên đều không tự nhận quyền. Hồ sơ bạn đọc cũ còn hoạt động được liên kết tự động nếu khớp cả MSSV và email trường. Thao tác này giữ mã nội bộ và lịch sử, bỏ mật khẩu cũ. |
| Hết hạn, bị khóa hoặc ra trường thì sao? | Thẻ Google hết hạn dừng phiên bạn đọc, không cấp QR hoặc quyền mới. Thủ thư vẫn xử lý nhận trả và thu nợ. Quản trị viên phải cập nhật tình trạng khi trường thông báo thay đổi. Phiên cũ không sống lại sau khi khóa rồi mở khóa. Các thẻ demo cũ chưa đặt hạn vẫn giữ dữ liệu ban đầu. |
| Tại sao khách vẫn thấy chữ trên trang đầu? | Phạm vi xem thử là trang PDF đầu, có thể có nội dung bài học. Khách không được mở trang 2. Khi quyền tài liệu hết hạn, ứng dụng dừng hiển thị và không nhận đánh dấu, đánh giá hay thêm mới vào tủ. |
| Mất mạng thì AI thế nào? | Chỉ rõ kết quả dự phòng cục bộ. Thử tóm tắt trang 8, trang in 1 tương ứng PDF 7 và trang 99 không có. Thử bốn điều kiện Coffman, hằng số k của RRF và câu hỏi mua CPU. So sánh Two-Phase Locking giữa Hệ Điều Hành và CSDL phân tán để thấy khi nào thiếu nguồn. |

## Thiết lập và giới hạn

- Google Auth Platform của SmartLib AI dùng ứng dụng Web thử nghiệm. Hai nguồn đã khai báo là `http://localhost` và `http://localhost:5173`. Dùng đúng tên localhost, tránh đổi sang IP hoặc cổng khác. Client ID ở `backend/.env`, tách biệt khóa Gemini. Đối chiếu [cấu hình web](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid) và [hướng dẫn xác minh Google](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token).
- Đã ghi nhận hồ sơ Google trường trên máy demo. Máy chủ đang yêu cầu miền Workspace `student.hcmute.edu.vn`. Nếu có lỗi, kiểm tra chính sách Google Workspace và miền `hd` do trường xác nhận. Không tắt kiểm tra miền để vượt qua lỗi. Không gửi mã đăng nhập, tệp cấu hình hoặc thông tin bảo mật cho người khác.
- Chỉ bật `SMARTLIB_LOCAL_DEMO=true` ở máy phát triển dùng dữ liệu mẫu. Tuyệt đối không công khai bản demo qua mạng. Khi dùng dữ liệu thật, tắt chế độ này và dùng tài khoản nhân viên được cấp riêng. Mỗi môi trường cần hai khóa ngẫu nhiên riêng cho phiên và QR.
- Thẻ mới có hạn một năm tính đến cuối ngày theo giờ Việt Nam. Đăng nhập lại giữ nguyên hạn, trạng thái khóa, dư nợ và lịch sử. Thẻ hết hạn được gia hạn tại thư viện theo nghiệp vụ cũ.

## Kết quả trên dữ liệu thử

| Kiểm tra | Kết quả |
|---|---|
| `npm --prefix backend test` | 62/62. Kiểm tra 43 mã ngành, điền khoa cho hồ sơ trống, giữ nguyên chỉnh sửa của quản trị viên, hai lần đăng nhập đầu đồng thời, đọc PDF và hỏi AI, lấy QR, xét hạn thẻ, quyền tài liệu, sai khoa, lịch sử dài hơn 400 ngày, hơn 200 khoản phạt, 51 đầu hết bản và câu hỏi trên giáo trình có dấu. Phần danh tính Google dùng phản hồi giả lập tại ranh giới thư viện xác thực. |
| `node demo/On-tap-SmartLib/04-thu-lich.cjs` | 6 nhóm. Dữ liệu và thời gian mô phỏng tách riêng. |
| `node demo/On-tap-SmartLib/06-thu-ngoai-le.cjs` | 16/16. Có cả lùi giờ mượn bản khác cùng đầu và quầy cũ hoàn tác nhầm lần thu mới. |
| `node --test backend/review/check-ai-live.cjs` | Trong ba lượt chạy, hai lượt đạt 5/5, một lượt 3/5 vì trắc nghiệm dùng dự phòng cục bộ khiến bài con và bài cha cùng trượt. Lượt cuối dùng đoạn văn thử, có embedding 3072 chiều, hỏi đúng PDF 7, từ chối giá, tóm tắt và trắc nghiệm. |
| `npm --prefix frontend run build` | Thành công, còn cảnh báo dung lượng gói JavaScript. |
| Chrome và máy chủ cục bộ | Đã thấy nút Google, mở được quản trị mẫu, kiểm tra chọn chương trình trên biểu mẫu, vào kho bạn đọc và mở QR 60 giây. Không lưu hồ sơ minh họa. Máy chủ nhận đúng bốn tài khoản mẫu, cấp QR và đọc tiến độ. Kho có 60 đầu và bốn PDF 12, 6, 6, 5 trang. Chưa thử TV hoặc camera QR vật lý. |

Trong lượt cuối, Google có hai phản hồi HTTP 503. SmartLib chuyển mô hình thành công cho cả phần tóm tắt và trắc nghiệm. Khi trình diễn, xem nhãn nguồn của từng câu trả lời. Nếu thấy **Dự phòng cục bộ**, giải thích rằng hệ thống đang dùng nội dung đã lập chỉ mục trên máy. Không giới thiệu kết quả đó là do Gemini tạo.
