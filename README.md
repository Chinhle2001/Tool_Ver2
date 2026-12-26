# Dược Viên Tool

Thu hoạch, bắt Linh Trùng và gieo lại cây ở Dược Viên (Tu Tiên Hội).

## Cài đặt

Cần Node.js 20 trở lên và Google Chrome.

1. IntelliJ IDEA: **File > Open**, chọn thư mục `duoc-vien-tool`.
2. Mở Terminal trong IntelliJ, chạy:

```
npm install
npm test
```

`npm test` chạy trên vườn giả lập, không đụng tới game.

## Chạy

| Lệnh | Việc làm |
|---|---|
| `npm start` | Mở bảng điều khiển trong terminal, tự quét mỗi 10 phút |
| `npm run terminal:mock` | Thử bảng điều khiển với vườn giả lập |

Tool điều khiển thẳng tab Dược Viên trong Chrome đang mở của bạn, không mở cửa sổ mới.
Làm một lần duy nhất: trong Chrome mở `chrome://inspect/#remote-debugging` và bật
"Allow remote debugging for this browser instance" (cần Chrome 144+). Chrome có thể hỏi
cho phép kết nối, bấm Cho phép. Sau đó mở sẵn tab Dược Viên đã đăng nhập rồi chạy lệnh.

Bảng điều khiển trên web: `npm run panel`, rồi mở http://127.0.0.1:3456.

### Bảng điều khiển terminal

Chạy `npm start` sau khi mở tab Dược Viên đã đăng nhập. Bảng hiển thị
các chậu chín, chưa trồng, có bọ và thời điểm quét gần nhất. Tool tự quét lại
mỗi 10 phút nhưng **không tự thu hoạch, bắt bọ hay gieo**.
Mỗi lần quét đọc dữ liệu bốn chậu trên từng tầng từ trang đang mở, không bấm
chậu, chuyển tầng hoặc tải lại trang. Kết quả phụ thuộc vào dữ liệu hiện có
trên trang game; nếu game chưa đồng bộ thì kết quả có thể chưa mới nhất.

- `quet`: quét lại ngay.
- `thu T1 1`: thu hoạch chậu 1 tầng T1.
- `thu T1`: thu hoạch các chậu chín trên tầng T1.
- `thu all`: thu hoạch các chậu chín trên tất cả tầng.
- `bo T1 1`: bắt bọ ở chậu 1 tầng T1.
- `bo T1`: bắt bọ trên tầng T1.
- `bo all`: bắt bọ trên tất cả tầng.
- `trong T1 1`: xem danh sách cây, nhập số tương ứng để gieo; nhập `0` để hủy.
- `trong T1`: trồng các chậu trống tầng T1; chọn một loại cho cả tầng hoặc chọn riêng từng chậu.
- `thoat`: thoát.

Sau mỗi thao tác, tool đọc lại trạng thái vườn. Bạn có thể thử giao diện với
vườn giả lập bằng `npm run terminal:mock`. Không thao tác trên tab game trong
khi tool đang quét hoặc thực hiện lệnh. Tool không ép kích thước tab; nếu chậu
không nằm trong vùng nhìn thấy, tool báo lỗi thay vì đoán tọa độ.
Tool chờ tầng và bảng điều khiển trong game sẵn sàng trước khi thao tác tiếp.
Với lệnh `all`, tool báo tầng đang xử lý và chờ trạng thái cập nhật sau mỗi lần kéo.

## Cấu hình (`config.json`)

- `crops`: cây mặc định theo tầng cho bảng điều khiển web. Bảng terminal yêu cầu chọn cây mỗi lần trồng.
- `maxSpendPerRound`: hạn mức Dược Tiền cho một thao tác trên terminal hoặc một lượt thao tác trên web.
  Khi trồng cả tầng, hạn mức được dùng chung; tool dự phòng chi phí cho tối đa
    bốn chậu khi kéo lướt. Nếu không đủ, tool chuyển sang từng chậu và dự phòng
    hai chậu mỗi lần kéo, rồi dừng khi không còn đủ hạn mức.

  Thu hoạch, bắt bọ hoặc trồng cùng một loại trên cả tầng dùng một lần kéo lướt.
  Trồng mỗi chậu một loại vẫn thao tác riêng từng chậu.

## Giới hạn

- Không bấm Chín ngay, Nhổ bỏ, Chiết Cành, mua bán, nhận lò hay mở tầng.
- Không chạm vào cửa sổ Chrome của tool khi nó đang chạy.
- Chỉ dùng trong phạm vi admin game đã cho phép.

# ToolClaude

# ToolClaude
