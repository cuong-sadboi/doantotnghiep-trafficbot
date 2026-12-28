# Đánh giá mô hình phát hiện bot

Chạy các lệnh sau trong thư mục `AI-service` với Python 3.12 và môi trường ảo riêng.

```sh
python -m pip install -r requirements.txt
python train.py
python -m unittest discover -s tests -v
python app.py
```

`train.py` tạo `model.pkl` và [metrics.json](metrics.json). Khởi động lại Flask sau khi huấn luyện vì dịch vụ giữ mô hình trong bộ nhớ. Chỉ nạp tệp pickle do chính bạn tạo. Dùng `python app.py` khi phát triển cục bộ.

## Triển khai trên Render

Docker huấn luyện lại trong quá trình build. Container dùng Gunicorn với một worker đồng bộ và giới hạn các thư viện tính toán ở một luồng để tiết kiệm RAM. Cổng lấy từ `PORT`, mặc định là 5000. Chọn `/health` làm đường dẫn kiểm tra trạng thái.

1. Tạo một khóa ngẫu nhiên bằng `python -c "import secrets; print(secrets.token_urlsafe(32))"` ở máy quản trị. Đặt cùng giá trị cho biến môi trường bí mật `AI_SERVICE_KEY` trên dịch vụ AI và backend NestJS. Không đưa khóa vào frontend, kho mã hoặc nhật ký.
2. Khi có khóa, backend gửi `Authorization: Bearer <AI_SERVICE_KEY>` đến tất cả các endpoint trừ `/health` qua HTTPS. Thiếu hoặc sai thông tin xác thực sẽ nhận HTTP 401.
3. Khi `RENDER=true` mà thiếu khóa, các API nghiệp vụ trả HTTP 503. Khóa đã khai báo nhưng rỗng, dưới 32 ký tự, chứa khoảng trắng hoặc ký tự ngoài ASCII in được cũng bị từ chối trong mọi môi trường. Chỉ khi chạy cục bộ trên mạng riêng mới nên bỏ hẳn biến này.

Đường dẫn `/health` chỉ kiểm tra khả năng nạp mô hình. Sau khi triển khai, cần gọi thêm `/model/info` từ backend với khóa hợp lệ để xác nhận cấu hình xác thực.

## Đọc kết quả

| Nguồn | Số mẫu | Vai trò |
| --- | ---: | --- |
| Dữ liệu giả lập | 8.000 | Huấn luyện Random Forest với 100 cây |
| Dữ liệu giả lập giữ riêng | 2.000 | Đo khả năng phân biệt các nhóm do cùng chương trình sinh ra |
| Log đã bỏ địa chỉ IP | 86 | So sánh dự đoán với nhãn do quy tắc gán |

Thuật toán loại các vector giả lập trùng nhau hoặc trùng với mẫu log trước khi chia tập giả lập theo tỷ lệ 80/20, phân tầng theo nhãn và cố định seed 42. Mọi chỉ số đều được tính từ dự đoán trên các tập giữ riêng.

Với dữ liệu đi kèm, mô hình đoán đúng 2.000/2.000 mẫu giả lập. Các nhóm giả lập có hành vi rất khác nhau. Kết quả này không cho biết độ chính xác trên website thực.

Ở tập log, mô hình đồng ý với quy tắc ở 48/86 lượt. Trong 31 lượt mà quy tắc xem là người dùng, mô hình đánh dấu 25 lượt là bot. Tập này chỉ có 38 vector khác nhau và cả 86 nhãn đều trùng cờ nhận dạng User-Agent. Cần thu thập nhãn độc lập, giữ riêng các website hoặc khoảng thời gian để kiểm định và đo tỷ lệ báo nhầm trước khi cân nhắc chặn tự động.

## Chuẩn bị dữ liệu

- `python generate_synthetic.py` tái tạo dữ liệu giả lập.
- `python parse_log.py <đường-dẫn-log> --output <đường-dẫn-csv>` nhóm request theo IP trong bộ nhớ. Tệp kết quả chỉ chứa bảy đặc trưng và nhãn quy tắc. Lệnh hỗ trợ định dạng log có hậu tố `response-time` trong tập mẫu gốc. Giữ log gốc ở ngoài kho mã.
- Một nhóm chỉ có một request nhận giá trị 60 request/phút theo quy ước khi khoảng thời gian bằng 0. Một IP có thể đại diện cho nhiều người dùng. Cờ `is_headless` dựa trên từ khóa User-Agent nên chỉ là tín hiệu gần đúng.

## API cho backend

- `GET /health` kiểm tra khả năng nạp mô hình.
- `GET /model/info` trả về cấu hình và danh sách đặc trưng.
- `POST /predict` nhận một đối tượng JSON. `POST /predict/batch` nhận khóa `sessions` chứa 1–500 đối tượng. Kích thước tối đa của mỗi yêu cầu là 1 MiB.

```json
{
  "requests_per_minute": 6,
  "session_duration": 120,
  "unique_pages": 8,
  "avg_click_interval": 10.9091,
  "is_headless": 0,
  "user_agent_length": 110,
  "visit_count": 12
}
```

`confidence` là điểm hỗ trợ lớp được chọn trong Random Forest. Mô hình chưa được hiệu chuẩn xác suất trên lưu lượng thực.
