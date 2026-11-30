<p align="center"><img src="public/logo-wordmark.svg" alt="WireGuard UI" width="320"></p>

<h3 align="center">Máy chủ VPN của riêng bạn, dựng xong trong vài phút,<br>với bảng điều khiển cho bạn thấy mọi thứ.</h3>

<p align="center">
  Một lệnh biến máy chủ Linux trống thành VPN WireGuard có giao diện web hiện đại.<br>
  Thêm điện thoại bằng mã QR, thêm laptop bằng một dòng lệnh, rồi xem ai đang trực tuyến, dùng bao nhiêu và lưu lượng đi đâu.
</p>

<p align="center">
  <a href="#cài-đặt-một-lệnh"><img src="https://img.shields.io/badge/c%C3%A0i%20%C4%91%E1%BA%B7t-m%E1%BB%99t%20l%E1%BB%87nh-88171A?style=flat-square" alt="Cài bằng một lệnh"></a>
  <img src="https://img.shields.io/badge/WireGuard-trong%20kernel-88171A?style=flat-square&logo=wireguard&logoColor=white" alt="WireGuard">
  <img src="https://img.shields.io/badge/m%C3%A1y%20ch%E1%BB%A7-kh%C3%B4ng%20c%E1%BA%A7n%20npm%2C%20Docker-3F3F46?style=flat-square" alt="Không cần npm hay Docker">
  <img src="https://img.shields.io/badge/RAM-kho%E1%BA%A3ng%2040%20MB-3F3F46?style=flat-square" alt="Khoảng 40 MB RAM">
  <a href="README.md"><img src="https://img.shields.io/badge/ng%C3%B4n%20ng%E1%BB%AF-Ti%E1%BA%BFng%20Vi%E1%BB%87t%20%7C%20English-3F3F46?style=flat-square" alt="Tiếng Việt và tiếng Anh"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/gi%E1%BA%A5y%20ph%C3%A9p-MIT-3F3F46?style=flat-square" alt="Giấy phép MIT"></a>
</p>

<p align="center">
  <a href="#cài-đặt-một-lệnh"><b>Cài đặt</b></a> ·
  <a href="#hình-ảnh"><b>Hình ảnh</b></a> ·
  <a href="#chạy-thử-trên-máy-chế-độ-demo"><b>Chạy thử</b></a> ·
  <a href="CHANGELOG.md"><b>Nhật ký thay đổi</b></a> ·
  <a href="README.md"><b>English</b></a>
</p>

```bash
curl -fsSL https://raw.githubusercontent.com/thanhsangdrive-netizen/vps_WireGuardUI/main/install.sh | sudo bash
```

![Tổng quan: thiết bị trực tuyến, tốc độ trực tiếp, lưu lượng hôm nay và tình trạng máy chủ](docs/screenshots/vi/dashboard.webp)

## Vì sao chọn WireGuard UI

<table>
<tr>
<td width="50%" valign="top">

### Chạy được sau vài phút
Một lệnh cài WireGuard, quy tắc tường lửa, chứng chỉ HTTPS hợp lệ và bảng điều khiển. Không Docker, không npm, không phải sửa file cấu hình nào. Chạy lại lệnh đó để cập nhật, thiết bị và lịch sử vẫn giữ nguyên.

</td>
<td width="50%" valign="top">

### Thêm thiết bị trong 30 giây
Điện thoại quét mã QR. Windows, macOS và Linux dán một dòng lệnh: nó cài ứng dụng WireGuard chính thức, thêm cấu hình và kết nối luôn. Hoặc gửi một link riêng, dùng một lần là hết hạn.

</td>
</tr>
<tr>
<td valign="top">

### Thấy rõ chuyện gì đang diễn ra
Ai đang trực tuyến, tốc độ trực tiếp, lưu lượng theo từng thiết bị và từng nhóm, sơ đồ trực tiếp của cả mạng, các trang web thiết bị truy cập và từng kết nối của chúng.

</td>
<td valign="top">

### Mọi thứ trong tầm tay
Giới hạn dung lượng và ngày hết hạn, tường lửa riêng cho từng thiết bị, chặn trang web, địa chỉ và cổng cho mọi người hoặc một nhóm, và nút bật tắt cho từng thiết bị.

</td>
</tr>
<tr>
<td valign="top">

### Không chỉ là VPN cho điện thoại
Vào mạng LAN ở văn phòng hay ở nhà từ bất cứ đâu, chạy nhiều mạng tách biệt, hoặc cho một số thiết bị ra internet qua máy chủ thứ hai ở nước khác.

</td>
<td valign="top">

### An toàn, và chỉ của riêng bạn
HTTPS, xác thực 2 lớp, đăng nhập một lần bằng Google, GitHub hoặc OpenID Connect, và nhật ký ghi lại mọi thay đổi. Không gửi dữ liệu đi đâu, không cần tài khoản cloud: mọi thứ nằm trên máy chủ của bạn.

</td>
</tr>
</table>

Đủ nhẹ cho gói VPS nhỏ nhất, có tiếng Việt và tiếng Anh, có giao diện tối, và cài lên điện thoại như một ứng dụng.

## Dùng để làm gì

- **Wi-Fi công cộng vẫn an toàn.** Điện thoại và laptop đi qua máy chủ của riêng bạn khi dùng Wi-Fi ở quán cà phê, khách sạn, sân bay.
- **Vào mạng văn phòng hay ở nhà từ bên ngoài.** Truy cập NAS, camera, máy in hoặc máy chủ file qua một router hay một máy Linux nhỏ đặt tại đó, không cần mở cổng (port forwarding).
- **VPN cho cả nhóm, không tính phí theo người.** Mỗi thiết bị một cấu hình, chia theo nhóm, xem mỗi người dùng bao nhiêu, và cắt quyền truy cập chỉ bằng một cú bấm khi có người nghỉ việc.
- **Một địa chỉ IP ở nước khác.** Một số thiết bị bạn chọn đi ra internet qua máy chủ thứ hai (Singapore, Mỹ, bất cứ đâu bạn thuê được), các thiết bị còn lại vẫn như cũ.
- **Khách và cộng tác viên.** Quyền truy cập tự hết vào một ngày nhất định hoặc khi dùng hết dung lượng, gửi đi bằng một link chỉ dùng được một lần.
- **Mạng sạch hơn.** Chặn tên miền quảng cáo, cờ bạc hay mã độc, cả một đuôi tên miền hoặc một cổng cho mọi người, có ngoại lệ cho những nhóm cần dùng.

## Hình ảnh

Ảnh chụp từ bản demo (`npm run demo`), dữ liệu là mẫu.

<table>
<tr>
<td width="50%"><img src="docs/screenshots/vi/clients.webp" alt="Danh sách client"><br><b>Danh sách client.</b> Trạng thái, nhóm, địa chỉ, mức dùng. Nhãn cho biết thiết bị nào là site, hết hạn, bị giới hạn hay đi internet qua cổng ra.</td>
<td width="50%"><img src="docs/screenshots/vi/client.webp" alt="Trang một client"><br><b>Trang một client.</b> Tốc độ hiện tại, tổng dữ liệu, biểu đồ sử dụng, các lần kết nối gần nhất và chi tiết cấu hình.</td>
</tr>
<tr>
<td><img src="docs/screenshots/vi/map.webp" alt="Sơ đồ mạng"><br><b>Sơ đồ mạng.</b> Internet → máy chủ → các mạng → thiết bị → mạng LAN phía sau, cập nhật trực tiếp, đường nét đứt là đang có lưu lượng.</td>
<td><img src="docs/screenshots/vi/analytics.webp" alt="Thống kê"><br><b>Thống kê.</b> Lưu lượng theo thời gian, theo nhóm, và biểu đồ nhiệt cho biết giờ nào trong tuần dùng nhiều nhất.</td>
</tr>
<tr>
<td><img src="docs/screenshots/vi/monitor.webp" alt="Giám sát"><br><b>Giám sát.</b> Các trang web thiết bị truy cập, địa chỉ chúng kết nối tới, từng phiên kết nối và nhật ký thao tác.</td>
<td><img src="docs/screenshots/vi/dashboard-dark.webp" alt="Giao diện tối"><br><b>Giao diện tối.</b> Theo cài đặt của máy, hoặc chọn Sáng / Tối trong menu tài khoản.</td>
</tr>
<tr>
<td><img src="docs/screenshots/vi/palette.webp" alt="Bảng lệnh"><br><b>Bảng lệnh</b> (<code>Ctrl K</code>). Đi tới bất kỳ trang, client hoặc thao tác nào bằng bàn phím.</td>
<td align="center"><img src="docs/screenshots/vi/mobile.webp" alt="Tổng quan trên điện thoại" width="45%"> <img src="docs/screenshots/vi/mobile-map.webp" alt="Sơ đồ mạng trên điện thoại" width="45%"><br><b>Trên điện thoại.</b> Thanh điều hướng ở dưới, sơ đồ mạng chuyển thành dạng cây.</td>
</tr>
</table>

## Toàn bộ tính năng

**Thiết bị**
- Mã QR cho điện thoại, file `.conf` hoặc mã QR dạng PNG, và link chia sẻ riêng có hạn dùng (có thể chỉ dùng được một lần).
- Một dòng lệnh cho Windows, macOS hoặc Linux: cài ứng dụng WireGuard chính thức, thêm cấu hình và kết nối, không phải tải file nào.
- Nhóm (Người dùng, Thiết bị, Địa điểm, Khách hoặc nhóm của riêng bạn) để lọc, thao tác nhiều thiết bị cùng lúc và so sánh lượng dùng.
- Thiết bị tự giữ khóa riêng, MTU và preshared key riêng cho từng thiết bị, đổi khóa.

**Theo dõi**
- Tốc độ trực tiếp, lưu lượng từ 1 giờ đến 90 ngày, thiết bị dùng nhiều nhất, lượng dùng theo nhóm và biểu đồ nhiệt theo thứ và giờ.
- **Mạng → Sơ đồ**: sơ đồ trực tiếp Internet → máy chủ → các mạng → thiết bị → mạng LAN phía sau, có hiệu ứng lưu lượng. Trên điện thoại là dạng cây gọn.
- Giám sát: trang web mỗi thiết bị tra cứu, mọi địa chỉ và cổng nó kết nối tới, từng phiên kết nối kèm IP công khai, dòng thời gian của từng thiết bị và nhật ký thao tác. Tất cả xuất được ra CSV.
- Số liệu Prometheus và JSON với bearer token. Tên số liệu giống wg-easy, nên dùng luôn được các dashboard Grafana của wg-easy.

**Kiểm soát**
- Giới hạn dung lượng (một lần hoặc theo tháng), ngày giờ hết hạn, và nút bật tắt cho từng thiết bị.
- Tường lửa riêng cho từng thiết bị, cách ly client, split hoặc full tunnel, IPv6.
- Chặn trang web, địa chỉ và cổng cho mọi người, một nhóm hoặc một thiết bị, có quy tắc cho phép làm ngoại lệ.

**Mạng**
- Nhiều interface (`wg0`, `wg1`, …), mỗi interface là một mạng có trang, cài đặt và client riêng.
- Site-to-site: mạng LAN phía sau một thiết bị, các thiết bị khác vào được.
- Cổng ra internet qua máy chủ khác, chọn được cách xử lý khi máy đó mất kết nối.
- Đủ tùy chọn WireGuard: endpoint và keepalive phía máy chủ, PreUp/PreDown, Table, FwMark, đổi khóa máy chủ.
- Tiếp quản máy chủ WireGuard đang chạy sẵn (ví dụ dựng bằng *wireguard-install*), giữ nguyên khóa và các peer nên không thiết bị nào phải cấu hình lại.

**Bảo mật**
- HTTPS với chứng chỉ Let's Encrypt (Caddy) hoặc chứng chỉ tự ký.
- Xác thực 2 lớp bằng ứng dụng xác thực, kèm mã khôi phục.
- Đăng nhập một lần bằng Google, GitHub hoặc bất kỳ nhà cung cấp OpenID Connect nào (Authentik, Authelia, Keycloak, Entra ID, Okta…).
- Nhật ký đăng nhập và thay đổi, sao lưu và khôi phục.

**Dùng hằng ngày**
- Hướng dẫn cài đặt ở lần đăng nhập đầu, chờ đến khi thiết bị đầu tiên thật sự kết nối.
- Bảng lệnh (`Ctrl/⌘ K`), phím tắt (`?` để xem danh sách), thao tác hàng loạt, cảnh báo khi rời trang chưa lưu.
- Giao diện sáng và tối, tiếng Việt và tiếng Anh, cài lên điện thoại hoặc máy tính như một ứng dụng.
- Nhỏ gọn: một tiến trình Node.js và SQLite. Server không dùng gói npm nào, giao diện web (React và shadcn/ui) đã build sẵn trong `public/`, nên máy chủ không bao giờ cần npm hay bước build.

---

## Cài đặt (một lệnh)

Yêu cầu: một máy chủ Linux (Ubuntu 22.04+, Debian 11+, Rocky/Alma/RHEL 9, Fedora, Arch hoặc openSUSE) có systemd, IP công khai và quyền root. Gói VPS nhỏ nhất thường là đủ, xem [Chọn máy chủ](#chọn-máy-chủ).

SSH vào máy chủ rồi chạy:

```bash
curl -fsSL https://raw.githubusercontent.com/thanhsangdrive-netizen/vps_WireGuardUI/main/install.sh | sudo bash
```

Nếu đã có tên miền trỏ về máy chủ, thêm nó vào để có HTTPS với chứng chỉ thật (nên dùng, xem [HTTPS](#https-nên-dùng)):

```bash
curl -fsSL https://raw.githubusercontent.com/thanhsangdrive-netizen/vps_WireGuardUI/main/install.sh | sudo bash -s -- --domain vpn.example.com
```

Trình cài đặt tải bản mới nhất từ repository này, cài WireGuard và giao diện web, rồi giữ một bản sao của chính nó ở `/opt/wireguard-ui/install.sh` để sau này cập nhật, đặt lại mật khẩu hoặc gỡ cài đặt. Các tùy chọn trong [Tùy chọn của trình cài đặt](#tùy-chọn-của-trình-cài-đặt) đặt sau `bash -s --`.

<details>
<summary>Đọc script trước khi chạy, hoặc cài từ bản git clone</summary>

Tải trình cài đặt về, đọc, rồi chạy. Chạy riêng như vậy, nó tự tải phần còn lại từ GitHub:

```bash
curl -fsSLO https://raw.githubusercontent.com/thanhsangdrive-netizen/vps_WireGuardUI/main/install.sh
less install.sh
sudo bash install.sh --domain vpn.example.com
```

Hoặc clone repository, khi đó trình cài đặt dùng file trong bản clone:

```bash
git clone https://github.com/thanhsangdrive-netizen/vps_WireGuardUI.git
cd vps_WireGuardUI
sudo bash install.sh
```

Muốn cài từ một bản fork, đặt `WGUI_TARBALL` bằng file nén của fork đó, ví dụ `curl -fsSL <fork>/install.sh | sudo WGUI_TARBALL=https://github.com/<user>/WireGuardUI/archive/refs/heads/main.tar.gz bash`. Thêm `WGUI_TARBALL_SHA256=<sha256>` để kiểm tra file nén theo một mã checksum đã biết.

</details>

Khi xong, trình cài đặt in ra địa chỉ và mật khẩu quản trị:

```
  ✓ WireGuard UI is ready

    Open:      https://203.0.113.10:51821
    Username:  admin
    Password:  k7PqW2mXr9TzHa4N   (change it in Settings)
```

Lỡ mất phần in ra? Mật khẩu được tạo vẫn nằm trong `/var/lib/wireguard-ui/initial-admin-password.txt` (chỉ root đọc được) cho đến khi bạn đổi mật khẩu trên giao diện:

```bash
sudo cat /var/lib/wireguard-ui/initial-admin-password.txt
```

**Mở cổng trong tường lửa/security group của nhà cung cấp cloud:** `51820/udp` (VPN) và `51821/tcp` (giao diện web). Nếu dùng `--domain` thì mở `80,443/tcp` thay cho `51821/tcp`.

Giao diện dùng HTTPS với chứng chỉ tự ký, nên trình duyệt sẽ cảnh báo một lần, cứ tiếp tục vào trang. Muốn chứng chỉ được trình duyệt tin cậy thì dùng `--domain` (bên dưới).

### HTTPS (nên dùng)

Trỏ một tên miền về máy chủ (bản ghi `A` với IP của máy chủ) rồi truyền nó cho trình cài đặt bằng `--domain`, như ở trên. Caddy được cài làm reverse proxy và tự lấy chứng chỉ Let's Encrypt. Khi đó giao diện web chỉ nghe trên localhost.

Thêm HTTPS cho bản đã cài:

```bash
sudo bash /opt/wireguard-ui/install.sh --domain vpn.example.com
```

Cổng 80 và 443 phải còn trống (không có web server nào khác) và truy cập được từ internet.

### Chọn máy chủ

Bản thân WireGuard UI cần khoảng 40 MB RAM và 200 MB ổ đĩa (đã gồm Node.js riêng của nó). Phần lớn bộ nhớ là của hệ điều hành và trình quản lý gói lúc cài đặt.

| | Tối thiểu | Nên dùng |
|---|---|---|
| CPU | 1 vCPU | 1 vCPU |
| RAM | 512 MB | 1 GB |
| Ổ đĩa | 5 GB | 10 GB SSD |
| Hệ điều hành | Bất kỳ bản nào ở trên | Ubuntu 24.04 LTS hoặc Debian 12 |
| Ảo hóa | KVM hoặc máy thật | KVM hoặc máy thật |
| Mạng | 1 địa chỉ IPv4 công khai | IPv4 và IPv6 |
| Kiến trúc CPU | x86_64, ARM64 hoặc ARMv7 | x86_64 hoặc ARM64 |

Theo số thiết bị:

| Số thiết bị | Gói gợi ý |
|---|---|
| Đến 10 (cá nhân, gia đình) | 1 vCPU, 512 MB đến 1 GB RAM |
| 10 đến 50 (nhóm, văn phòng nhỏ) | 1 vCPU, 1 GB RAM, từ 1 TB lưu lượng mỗi tháng |
| Trên 50 | 2 vCPU, 2 GB RAM, cổng 1 Gbps |

Cần kiểm tra trước khi mua:

- **KVM, không phải OpenVZ hay LXC.** WireGuard chạy trong kernel. Gói OpenVZ/LXC dùng chung kernel với máy chủ vật lý nên thường không tạo được interface WireGuard. Trình cài đặt sẽ dừng và báo lỗi nếu kernel không hỗ trợ WireGuard (Linux 5.6+ có sẵn).
- **RAM 512 MB thì chọn Debian hoặc Ubuntu.** `dnf` trên Rocky, Alma và Fedora tốn nhiều bộ nhớ và có thể hết RAM giữa chừng khi cài. Nếu muốn dùng các bản đó, hãy thêm 1 GB swap trước.
- **Lưu lượng hàng tháng quan trọng hơn CPU.** Một vCPU xử lý được vài trăm Mbit/s lưu lượng WireGuard. Khi thiết bị gửi toàn bộ lưu lượng qua VPN, lưu lượng hàng tháng của máy chủ gần bằng tổng lượng dùng của mọi thiết bị. Ví dụ 5 người, mỗi người 50 GB/tháng, cần ít nhất 250 GB.
- **Gần người dùng.** Độ trễ cộng vào mọi kết nối, nên chọn khu vực gần nhất. Với Việt Nam, Singapore, Hồng Kông và Tokyo là gần. Chọn nhà cung cấp trong nước nếu cần IP Việt Nam.
- **Tường lửa cloud.** Trình cài đặt mở cổng trong ufw hoặc firewalld trên máy chủ, còn tường lửa hoặc security group của nhà cung cấp thì bạn phải tự mở (các cổng ở trên).

### Tùy chọn của trình cài đặt

| Tùy chọn | Mặc định | |
|---|---|---|
| `--host <ip\|domain>` | IP công khai tự phát hiện | Địa chỉ ghi vào cấu hình client |
| `--port <port>` | `51820` | Cổng UDP của WireGuard |
| `--ui-port <port>` | `51821` | Cổng TCP của giao diện web |
| `--subnet <cidr>` | `10.8.0.1/24` | Địa chỉ máy chủ VPN + subnet |
| `--ipv6` | tắt | Cấp thêm IPv6 cho client (`fd42:42:42::/64`) |
| `--dns <list>` | `1.1.1.1, 1.0.0.1` | DNS đẩy xuống client |
| `--interface <name>` | `wg0` | Tên interface WireGuard |
| `--domain <domain>` | | Bật HTTPS với Caddy |
| `--password <pass>` | ngẫu nhiên | Mật khẩu quản trị ban đầu. Dùng `--password -` để gõ mật khẩu thay vì để nó trên dòng lệnh |
| `--insecure-http` | | Chạy giao diện bằng HTTP thường (mặc định là HTTPS với chứng chỉ tự ký) |
| `--import` | | Tiếp quản máy chủ WireGuard đang chạy sẵn trên máy này, giữ nguyên khóa, cổng, subnet và các peer (có giữ bản sao lưu) |
| `--force` | | Thay thế interface WireGuard hoặc `wg0.conf` không do công cụ này tạo, không nhập vào (có giữ bản sao lưu) |
| `--reset-password` | | In ra mật khẩu quản trị mới (hoặc đặt mật khẩu truyền qua `--password`) |

Các tùy chọn này chỉ áp dụng cho lần cài đầu tiên. Sau đó mọi thứ đổi trong **Cài đặt**. Với lệnh cài một dòng, đặt chúng sau `bash -s --`, ví dụ:

```bash
curl -fsSL https://raw.githubusercontent.com/thanhsangdrive-netizen/vps_WireGuardUI/main/install.sh | sudo bash -s -- --ipv6 --dns 9.9.9.9
```

### Cập nhật

```bash
sudo bash /opt/wireguard-ui/install.sh
```

Lệnh này tải bản mới nhất từ GitHub, thay chương trình và Node.js, cập nhật `wireguard-tools`, và giữ nguyên mọi client, cài đặt và lịch sử lưu lượng. Bản cài trước phiên bản 2.0.0 chưa có bản sao trong `/opt/wireguard-ui`: hãy chạy lệnh cài một dòng một lần thay vào đó. Nếu cài từ bản git clone, chạy `git pull` rồi `sudo bash install.sh` trong thư mục clone.

Cuối cùng nó báo đã cập nhật từ phiên bản nào lên phiên bản nào, ví dụ `Updated from v1.0.0 to v2.0.0 (3f2a1bc)`. Số phiên bản theo [semantic versioning](https://semver.org), và [CHANGELOG.md](CHANGELOG.md) ghi những gì thay đổi ở mỗi phiên bản. **Cài đặt → Giới thiệu** hiện phiên bản đang chạy và bản dựng của nó: mã commit git tạo ra bản đó, nên hai bản cài cùng phiên bản vẫn phân biệt được.

### Giữ WireGuard luôn mới

WireGuard gồm hai phần, cập nhật theo hai cách khác nhau:

| Phần | Là gì | Cập nhật thế nào |
|---|---|---|
| `wireguard-tools` | các lệnh `wg` và `wg-quick` | **Cài đặt → Cập nhật → Cập nhật ngay**, hoặc chạy lại trình cài đặt. Tunnel vẫn chạy, không thiết bị nào bị ngắt |
| Kernel module | phần chuyển lưu lượng, có sẵn trong Linux 5.6+ | theo bản cập nhật hệ thống (`sudo apt upgrade`, `sudo dnf upgrade`, …), có hiệu lực sau khi khởi động lại máy |

**Cài đặt → Cập nhật** hiện các phiên bản đang cài (tools, gói, kernel, module), kiểm tra bản `wireguard-tools` mới mỗi ngày một lần, và hiện một chấm ở **Cài đặt** khi có bản mới hoặc khi máy chủ đang chờ khởi động lại (`/var/run/reboot-required`). **Kiểm tra ngay** làm mới danh sách gói trước. **Cập nhật ngay** chạy trình quản lý gói trên máy chủ và hiện log trực tiếp trên trang. Mỗi lần cập nhật đều được ghi vào nhật ký thao tác.

Cập nhật từ web hoạt động với apt (Debian/Ubuntu), dnf/yum (họ Fedora/RHEL) và zypper (openSUSE). Trên Arch, trang chỉ hiện lệnh để bạn tự chạy, vì Arch không hỗ trợ nâng cấp từng phần (`pacman -Syu`). Trong Docker, trang nhắc bạn kéo image mới, vì thay đổi bên trong container sẽ mất khi container được tạo lại.

### Gỡ cài đặt

```bash
sudo bash /opt/wireguard-ui/install.sh --uninstall           # giữ dữ liệu trong /var/lib/wireguard-ui
sudo bash /opt/wireguard-ui/install.sh --uninstall --purge   # xóa toàn bộ
```

---

## Docker (cách khác)

Clone repository và đặt `WG_HOST` trong `docker-compose.yml` bằng IP công khai hoặc tên miền của máy chủ, rồi:

```bash
git clone https://github.com/thanhsangdrive-netizen/vps_WireGuardUI.git && cd vps_WireGuardUI
nano docker-compose.yml            # đặt WG_HOST
docker compose up -d
docker compose logs wireguard-ui   # hiện mật khẩu quản trị được tạo
```

Container cần `NET_ADMIN` và IP forwarding (đã đặt sẵn trong file compose), và kernel máy chủ phải có WireGuard (Linux 5.6+). Nếu thêm interface trên giao diện, hãy publish thêm cổng UDP của chúng trong `ports:`, hoặc dùng `network_mode: host`.

---

## Chạy thử trên máy (chế độ demo)

Trên bất kỳ hệ điều hành nào có Node.js 22.13 trở lên:

```bash
git clone https://github.com/thanhsangdrive-netizen/vps_WireGuardUI.git && cd vps_WireGuardUI
npm run demo
```

Mở http://localhost:51821 và đăng nhập bằng `admin` / `admin`. Chế độ demo giả lập WireGuard và tạo sẵn 60 ngày lưu lượng mẫu. Nó không bao giờ thay đổi hệ thống của bạn. Không có `--demo` trên máy không phải Linux, ứng dụng chạy ở chế độ *mock*: cơ sở dữ liệu trống và không thay đổi hệ thống.

Chạy test bằng `npm test`.

### Phát triển giao diện web

Mã nguồn giao diện nằm trong `web/` (React, TypeScript, Tailwind CSS, shadcn/ui, build bằng Vite). Bản build ra `public/` và được commit, nên máy chủ không bao giờ cần npm. Khi `npm run demo` đang chạy trong thư mục dự án:

```bash
cd web
npm install
npm run dev      # http://localhost:5173, tự tải lại khi sửa, API đi tới bản demo
npm run build    # kiểm tra kiểu, rồi ghi ra ../public
```

Quy ước (thành phần, màu sắc, bản dịch) nằm trong [web/CONVENTIONS.md](web/CONVENTIONS.md).

Khi ra phiên bản mới, tăng `version` trong `package.json` và `web/package.json` (số cuối khi sửa lỗi, số giữa khi thêm tính năng, số đầu khi có thay đổi người dùng phải để ý) và thêm mục của nó lên đầu [CHANGELOG.md](CHANGELOG.md). `npm test` kiểm tra hai chỗ này khớp nhau. Bản dựng (commit và ngày) không cần làm gì: `git archive` và file tải về từ GitHub tự ghi vào `server/build.json`, còn trình cài đặt tự ghi khi cài từ một bản git checkout.

---

## Cách dùng

**Lần đăng nhập đầu: hướng dẫn cài đặt.** Trên bản cài mới, hướng dẫn tự mở và đi qua từng bước: đổi mật khẩu quản trị được tạo, kiểm tra địa chỉ máy chủ (kèm lời nhắc mở cổng UDP trong tường lửa cloud), thêm thiết bị đầu tiên (điện thoại, Windows, macOS hoặc Linux) và kết nối nó bằng mã QR hoặc lệnh một dòng. Hướng dẫn chờ đến khi thiết bị thật sự kết nối, rồi gợi ý bước tiếp theo (thêm thiết bị, xác thực 2 lớp, nhóm, sơ đồ mạng). Mở lại bất cứ lúc nào từ menu tài khoản, bảng lệnh hoặc danh sách việc cần làm trên trang tổng quan (**Hướng dẫn cài đặt**).

Làm bằng tay:

1. **Client → Client mới.** Đặt tên và, nếu muốn, hạn dùng hoặc giới hạn dữ liệu. Mã QR hiện ra ngay.
2. Trên điện thoại, cài ứng dụng WireGuard rồi chạm **+ → Scan from QR code** (quét mã QR). Trên máy tính, tải file `.conf` rồi nhập vào ứng dụng (hoặc dùng [lệnh một dòng](#kết-nối-máy-tính-bằng-một-lệnh)).
3. Client chuyển sang **Trực tuyến** trong vài giây. Trang tổng quan và trang client hiện tốc độ trực tiếp, lượng dùng và lịch sử kết nối.

![Hộp thoại Kết nối, tab Điện thoại: mã QR để quét bằng ứng dụng WireGuard](docs/screenshots/vi/connect-phone.webp)

Những gì làm được với một client:

| Thao tác | Kết quả |
|---|---|
| Bật/tắt | Gỡ hoặc thêm lại peer ngay lập tức, không làm rớt các client khác |
| Link chia sẻ | Tạo một trang riêng (hiệu lực 1 giờ / 24 giờ / 7 ngày) có mã QR và nút tải xuống, để gửi cho người khác |
| Giới hạn dữ liệu | Client bị tắt khi dùng hết. Giới hạn theo tháng được đặt lại vào ngày 1 |
| Hạn dùng | Client bị tắt vào đúng ngày giờ đó |
| Đổi khóa | Cấp khóa mới. Cấu hình cũ ngừng hoạt động |
| Allowed IPs | Toàn bộ qua VPN (`0.0.0.0/0, ::/0`), chỉ subnet VPN (split tunnel), hoặc VPN cùng các mạng site |
| Khóa riêng của thiết bị | Dán khóa công khai thay vì để máy chủ tạo. Khóa riêng không bao giờ rời khỏi thiết bị, bạn nhận một mẫu cấu hình thay cho mã QR |
| Khóa chia sẻ trước (PSK) | Bật hoặc tắt bất cứ lúc nào (khi đó thiết bị cần cấu hình mới) |
| MTU | Riêng cho từng client, ghi đè mặc định của interface |

### Nhóm

**Client → Nhóm** chia client theo người hoặc thứ dùng chúng. Mỗi nhóm có một loại (Người dùng, Thiết bị, Địa điểm, Khách, Khác) và một màu hiện ở mọi nơi: danh sách client, sơ đồ mạng và thống kê.

- Khi trang Nhóm còn trống, một cú bấm tạo sẵn bốn nhóm khởi đầu.
- Chọn nhóm trong form client, hoặc chọn nhiều client trong danh sách rồi dùng **Chuyển vào nhóm**.
- Lọc danh sách client bằng các chip nhóm, hoặc mở `#/clients?group=<id>`.
- **Thống kê → Mức sử dụng theo nhóm** cho biết mỗi nhóm dùng bao nhiêu. File CSV xuất ra có cột nhóm.
- Xóa nhóm không bao giờ xóa client, client chỉ trở thành không thuộc nhóm nào.

### Phím tắt

| Phím | Tác dụng |
|---|---|
| `Ctrl K` / `⌘ K` | Bảng lệnh: đi tới bất kỳ trang, client hoặc thao tác nào |
| `/` | Tìm kiếm trên trang hiện tại |
| `n` | Client mới |
| `g` rồi `d` / `c` / `n` / `m` / `a` / `l` / `s` | Tới Tổng quan / Client / Mạng / Sơ đồ mạng / Thống kê / Giám sát / Cài đặt |
| `?` | Xem tất cả phím tắt |

### Site-to-site (mạng LAN phía sau một client)

Để cả một mạng truy cập được qua một client (router văn phòng, hộp NAS ở nhà), nhập mạng đó ở **Sửa → Site-to-site & phía máy chủ → Mạng phía sau client này**, ví dụ `192.168.1.0/24`.

- Máy chủ thêm mạng đó vào AllowedIPs của peer và thêm route trong kernel.
- Trên thiết bị, bật IP forwarding (`sysctl -w net.ipv4.ip_forward=1`) để nó chuyển lưu lượng vào mạng LAN.
- Các client khác vào được site khi Allowed IPs của chúng có mạng đó. Chọn mẫu **VPN + mạng các site**.
- **Máy chủ kết nối tới** (endpoint) và **Keepalive phía máy chủ** dành cho peer có địa chỉ công khai cố định mà máy chủ cần tự kết nối tới.

### Cổng ra internet (đi ra qua máy chủ khác)

Một máy chủ thứ hai của bạn có thể làm **cổng ra internet** cho một mạng: các thiết bị bạn chọn ra internet qua nó và mang địa chỉ của nó (nước khác, nhà cung cấp khác), còn máy chủ này, trang quản trị và mọi thiết bị khác vẫn ra internet trực tiếp như cũ.

1. Thêm một client cho máy chủ kia (ví dụ "US server"). Ở **Sửa → Cổng ra internet**, bật **Cho các thiết bị khác đi internet qua máy này** rồi chọn ai đi qua nó: **Mọi thiết bị trong mạng này**, hoặc **Các nhóm và thiết bị được chọn**.
2. Mở **Kết nối → Linux** của client đó và chạy lệnh trên máy chủ kia. Cấu hình của nó bật IP forwarding và NAT ở đó (PostUp/PostDown), chỉ gửi các mạng VPN ngược lại qua tunnel, giữ nguyên DNS của máy chủ đó và luôn giữ kết nối (keepalive 25).

![Sửa client → Cổng ra internet: bật cổng ra, chọn nhóm Staff đi qua nó, và chọn điều xảy ra khi cổng ra mất kết nối](docs/screenshots/vi/exit.webp)

Nhãn **Cổng ra** đánh dấu nó trong danh sách client, **Qua …** đánh dấu các thiết bị đang dùng nó, và trang client cho biết cổng ra có đang hoạt động không.

- **Cách hoạt động.** Mỗi thiết bị được chọn có hai quy tắc định tuyến theo địa chỉ nguồn trên máy chủ này (độ ưu tiên 21000 + 2 × id mạng và số kế tiếp). Quy tắc thứ nhất tra bảng main nhưng bỏ qua default route, nên VPN, các site phía sau client và các mạng khác của máy chủ vẫn đi như cũ. Quy tắc thứ hai đẩy phần còn lại (internet) sang bảng của cổng ra (51900 + id mạng), bảng này dẫn vào interface WireGuard, nơi cổng ra là peer duy nhất có thêm `0.0.0.0/0`. `0.0.0.0/0` được thêm vào peer đang chạy, không bao giờ ghi vào `wg0.conf` (nếu ghi, wg-quick sẽ đẩy cả máy chủ đi qua cổng ra). Định tuyến được kiểm tra mỗi 10 giây và tự sửa nếu interface bị khởi động lại bằng tay.
- **Khi cổng ra mất kết nối** (nó gửi keepalive mỗi 25 giây, nên một phút không nghe thấy gì là đủ để biết, chậm nhất khoảng 70 giây): các thiết bị của nó ra internet trực tiếp từ máy chủ này cho đến khi cổng ra kết nối lại. Nếu bạn chọn **Các thiết bị không có internet cho đến khi cổng kết nối lại**, chúng sẽ không có internet, để không bao giờ dùng địa chỉ của máy chủ này. Cả hai lần chuyển đổi đều được ghi vào nhật ký hoạt động.
- **Giới hạn.**
  - Mỗi mạng một cổng ra. Muốn nhiều cổng ra thì tạo thêm mạng (`wg1`, `wg2`, …), mỗi mạng một cổng ra.
  - Chỉ IPv4: IPv6 ra internet bị từ chối với các thiết bị dùng cổng ra, nên chúng tự quay về IPv4 qua cổng ra, và máy chủ cổng ra không cần IPv6.
  - Chỉ thiết bị gửi toàn bộ lưu lượng qua VPN (Allowed IPs `0.0.0.0/0`) mới dùng cổng ra.
  - Cổng ra không thể có giới hạn dữ liệu (nó chở lưu lượng của mọi người).
  - Khi bật giám sát, truy vấn DNS vẫn do máy chủ này trả lời, từ vị trí của máy chủ này.
  - Khi thêm một mạng site về sau, chạy lại lệnh trên cổng ra để nó gửi cả mạng đó về.
  - Máy chủ cổng ra không được dùng cùng subnet VPN này cho máy chủ WireGuard riêng của nó.
- **Chặn lưu lượng giữa các client** vẫn tách các client khỏi nhau và khỏi các site, nhưng không còn chặn đường ra internet qua cổng ra. Khi đó bật hoặc tắt cổng ra sẽ khởi động lại interface một lần.

### Nhiều mạng

**Mạng → Thêm mạng** tạo thêm một interface WireGuard (`wg1`, `wg2`, …) có cổng, subnet và khóa riêng. Thường dùng để tách các kết nối site-to-site khỏi điện thoại và laptop, hoặc tách các nhóm người dùng. Mỗi client thuộc một mạng. Hãy mở cổng UDP mới trong tường lửa cloud, còn ufw hoặc firewalld thì ứng dụng tự mở.

Mỗi mạng có trang riêng (**Mạng → wg0**):

- **Tổng quan**: trạng thái chạy, số client trực tuyến, tốc độ trực tiếp, tổng lưu lượng từ trước đến nay, các client của mạng, và thông tin kết nối (endpoint, khóa công khai, subnet, DNS, chế độ tunnel).
- **Cài đặt**: địa chỉ và cổng, mặc định cho client (DNS, allowed IPs, keepalive), truy cập (chặn lưu lượng giữa các client, cho phép vào các mạng khác), định tuyến nâng cao và hook tường lửa, và vùng nguy hiểm (đổi khóa máy chủ, xóa mạng).
- **Menu ⋯**: khởi động lại, xem cấu hình máy chủ được tạo, nhập một `wg0.conf`.

Mặc định các mạng tách biệt với nhau.

### Chuyển từ hệ thống WireGuard khác

- **Bằng trình cài đặt:** `sudo bash install.sh --import` (hoặc `curl -fsSL https://raw.githubusercontent.com/thanhsangdrive-netizen/vps_WireGuardUI/main/install.sh | sudo bash -s -- --import`) tiếp quản một `wg0` do script khác (ví dụ *wireguard-install*) dựng lên. Nó giữ nguyên khóa máy chủ, cổng, subnet và mọi peer, nên các thiết bị vẫn chạy mà không phải đổi gì.
- **Trên giao diện:** **Mạng → Nhập cấu hình** dán hoặc tải lên bất kỳ `wg0.conf` máy chủ nào vào một mạng.
- **Peer hiện ra thế nào:** peer được nhập hiện là client *Khóa trên thiết bị*, vì khóa riêng của chúng nằm trên thiết bị. Các comment như `### Client alice` trở thành tên client.

### Tùy chọn nâng cao của interface

Ở **Mạng → (một mạng) → Cài đặt → Định tuyến và tường lửa (nâng cao)**: interface ra internet dùng cho NAT, `Table` định tuyến (`off`, `auto`, hoặc một bảng cho policy routing), `FwMark`, và các hook `PreUp`/`PostUp`/`PreDown`/`PostDown`. **Đổi khóa máy chủ** cấp cặp khóa máy chủ mới. Sau đó mọi thiết bị trên interface đều cần cấu hình mới.

---

## Cách hoạt động

```
 browser ──HTTP(S)──▶ Node.js (server/)  ──writes──▶ /etc/wireguard/wg0.conf
                          │   ▲                       │
                          │   └─ wg show wg0 dump ◀───┤  wg-quick@wg0 (systemd)
                          ▼        every 5 s          │  wg syncconf for live peer changes
                SQLite /var/lib/wireguard-ui          ▼
   clients · traffic per minute/hour · sessions · audit log
```

- **Cơ sở dữ liệu là nguồn chuẩn.** Mỗi interface có một `wgN.conf` được tạo từ cơ sở dữ liệu. Thay đổi peer được áp dụng bằng `wg syncconf` (cùng route kernel cho các mạng site), nên client đang kết nối không bị rớt. Đổi cổng, subnet, hook hoặc khóa máy chủ chỉ khởi động lại đúng interface đó.
- **VPN vẫn chạy khi giao diện web dừng.** Interface là một unit systemd `wg-quick@wg0` tiêu chuẩn.
- **Đếm lưu lượng** chuyển các bộ đếm cộng dồn của WireGuard thành lượng dùng theo từng phút. Trường hợp interface khởi động lại làm bộ đếm về 0 cũng được xử lý. Dữ liệu theo phút giữ 48 giờ, theo giờ giữ 400 ngày.
- **Client được tính là trực tuyến** khi lần bắt tay (handshake) gần nhất cách đây dưới 3 phút. Mỗi khoảng trực tuyến được ghi thành một *kết nối* kèm endpoint và lượng dữ liệu.
- **Quy tắc NAT/forwarding** được tạo thành `PostUp`/`PostDown` bằng iptables (`MASQUERADE` ra interface internet tự phát hiện). Mỗi quy tắc được xóa trước khi thêm, nên khởi động lại không bao giờ để lại quy tắc trùng hay sót. Nếu firewalld hoặc ufw đang bật, cổng WireGuard cũng được mở ở đó mỗi khi interface khởi động. Có thể ghi đè các quy tắc ở Mạng → (một mạng) → Cài đặt → Định tuyến và tường lửa (nâng cao).

### File

| Đường dẫn | Nội dung |
|---|---|
| `/opt/wireguard-ui/` | Chương trình và Node.js riêng |
| `/var/lib/wireguard-ui/wireguard-ui.db` | Toàn bộ dữ liệu (client, khóa, lịch sử) |
| `/etc/wireguard-ui/wireguard-ui.env` | Cài đặt dịch vụ (cổng, địa chỉ nghe) |
| `/etc/wireguard/wg0.conf`, `wg1.conf`, … | Cấu hình WireGuard được tạo, mỗi interface một file |

Log: `journalctl -u wireguard-ui -f`

### Cấu hình (biến môi trường)

| Biến | Mặc định | |
|---|---|---|
| `WGUI_PORT` | `51821` | Cổng giao diện web |
| `WGUI_BIND` | `0.0.0.0` | Địa chỉ nghe (`127.0.0.1` khi chạy sau proxy) |
| `WGUI_TRUST_PROXY` | `0` | Tin `X-Forwarded-For/-Proto` (bật khi chạy sau Caddy/nginx) |
| `WGUI_DATA_DIR` | `/var/lib/wireguard-ui` | Nơi lưu cơ sở dữ liệu |
| `WGUI_POLL_MS` | `5000` | Chu kỳ lấy mẫu lưu lượng |
| `WGUI_SESSION_DAYS` | `7` | Thời hạn phiên đăng nhập (ngày) |
| `WGUI_ADMIN_USER` / `WGUI_ADMIN_PASSWORD` | `admin` / ngẫu nhiên | Tài khoản quản trị đầu tiên |
| `WG_HOST`, `WG_PORT`, `WG_ADDRESS`, `WG_ADDRESS6`, `WG_DNS`, `WG_INTERFACE`, `WG_MTU`, `WG_KEEPALIVE`, `WG_ALLOWED_IPS` | | Mặc định cho interface đầu tiên ở lần chạy đầu |
| `WGUI_IMPORT_EXISTING` | `0` | Ở lần chạy đầu, nhập `wg0.conf` có sẵn mà nó thay thế (được đặt bởi `--import`) |

---

### Kết nối máy tính bằng một lệnh

Hộp thoại **Kết nối** của client có một tab cho mỗi loại thiết bị: **Điện thoại** (mã QR), **Windows**, **macOS**, **Linux** và **File và link**. Mở tab Windows, macOS hoặc Linux sẽ tạo một lệnh một dòng:

- **Windows**: mở PowerShell bằng quyền quản trị (Run as administrator) rồi dán lệnh. Lệnh tải bộ cài WireGuard chính thức mới nhất từ download.wireguard.com, kiểm tra chữ ký số hợp lệ của "WireGuard LLC", cài đặt không cần hỏi, lưu cấu hình (chỉ SYSTEM và Administrators đọc được) và chạy nó như một tunnel service, tự bật lại sau khi khởi động máy.
- **macOS**: dán vào Terminal (không cần sudo, lệnh sẽ hỏi mật khẩu máy Mac khi cần). Nếu đã cài ứng dụng WireGuard, cấu hình mở trong ứng dụng (bấm Allow, rồi Activate). Nếu chưa, lệnh cài `wireguard-tools` bằng Homebrew, kết nối bằng `wg-quick` và thêm một LaunchDaemon để tunnel tự bật lại sau khi khởi động máy. Nếu không có cả hai, lệnh mở WireGuard trên App Store và thêm cấu hình ngay khi ứng dụng được cài.
- **Linux**: dán vào terminal (lệnh chạy với sudo). Lệnh cài `wireguard-tools` bằng trình quản lý gói của hệ thống, lưu `/etc/wireguard/<name>.conf` và bật `wg-quick@<name>`.

![Hộp thoại Kết nối, tab Windows: hai bước và lệnh một dòng có nút sao chép](docs/screenshots/vi/connect-windows.webp)

**Tắt và bật lại.** Bên dưới lệnh, mục **Cách tắt hoặc bật lại VPN** có hai lệnh cho máy đó, mỗi lệnh có nút copy (script cũng in ra hai lệnh này khi chạy xong). Đã tắt thì VPN vẫn tắt sau khi khởi động lại máy. Bật lại thì nó lại tự chạy mỗi khi khởi động. Vô hiệu hóa thiết bị trên trang quản trị không tắt VPN trên máy: những gì máy gửi qua VPN chỉ đơn giản là ngừng hoạt động.

| Hệ điều hành | Tắt | Bật lại |
|---|---|---|
| Windows (PowerShell quyền quản trị) | `& "$env:ProgramFiles\WireGuard\wireguard.exe" /uninstalltunnelservice <name>` | `& "$env:ProgramFiles\WireGuard\wireguard.exe" /installtunnelservice "$env:ProgramData\WireGuard UI\<name>.conf"` |
| macOS, cài bằng Homebrew | `sudo launchctl disable system/com.wireguard-ui.<name>; sudo env PATH="$(brew --prefix)/bin:$PATH" wg-quick down <name>` | như trên, đổi thành `enable` và `up` |
| macOS, ứng dụng WireGuard | biểu tượng WireGuard trên thanh menu | như trên |
| Linux có systemd | `sudo systemctl disable --now wg-quick@<name>` | `sudo systemctl enable --now wg-quick@<name>` |
| Linux không có systemd | `sudo wg-quick down <name>` | `sudo wg-quick up <name>` |

`<name>` là tên client viết thường, khoảng trắng đổi thành dấu gạch ngang, tối đa 15 ký tự (với "Home WinPC" là `home-winpc`). Chạy lại lệnh cài đặt cũng bật VPN lên lại.

Lệnh chỉ dùng được **một lần**, trong vòng 24 giờ. Nó gửi request POST, nên các ứng dụng chat tạo bản xem trước link không thể dùng mất nó. Khi trang quản trị dùng chứng chỉ tự ký, lệnh ghim đúng chứng chỉ đó (curl `--pinnedpubkey`, trên Windows là `curl.exe` có sẵn), nên vẫn an toàn khi không có chứng chỉ được tin cậy. Script macOS và Linux chạy bên trong một hàm, nên không thứ gì nó khởi chạy có thể đọc phần còn lại của script từ pipe. Windows cần bản 10 (1803) trở lên.

### Quy tắc truy cập (tường lửa riêng cho từng client)

Ở **Sửa client → Quy tắc truy cập (tường lửa)**, bật **Chỉ cho phép các đích bên dưới** rồi liệt kê những gì client được phép tới, mỗi dòng một mục:

| Quy tắc | Cho phép |
|---|---|
| `192.168.1.0/24` | cả một mạng, mọi giao thức |
| `10.0.0.5:443` | cổng 443 (TCP và UDP) trên một máy |
| `10.0.0.5:443/tcp` | chỉ TCP |
| `10.0.0.5:8000-8100/udp` | một dải cổng |
| `192.168.1.1/icmp` | ping |
| `any:443/tcp` | cổng 443 ở mọi nơi, kể cả internet |
| `[fd00::5]:22/tcp` | IPv6 (dùng ngoặc vuông khi có cổng) |

Mọi thứ khác từ client đó đều bị chặn, kể cả chính máy chủ. DNS tới các máy chủ DNS của client (và tới địa chỉ tunnel của máy chủ, nơi trả lời DNS khi bật giám sát) vẫn được phép, và phản hồi của các kết nối không do client khởi tạo luôn đi qua. Các quy tắc nằm trong một chain iptables cho mỗi mạng (`WGUI-wg0`), thay đổi ngay không cần khởi động lại, và cũng được ghi vào PostUp để có hiệu lực ngay từ lúc khởi động.

### Giám sát (kết nối, trang web, lưu lượng)

Mở **Giám sát** trong menu (thay cho trang Hoạt động cũ). Lịch sử kết nối và nhật ký thao tác luôn được ghi. Trang web và lưu lượng tắt cho đến khi bạn bật giám sát bằng nút cài đặt. Khi bật, mỗi client có:

| Tab | Nội dung |
|---|---|
| **Kết nối** | Mỗi phiên: bắt đầu và kết thúc lúc nào, đến từ IP công khai nào, mọi IP nó chuyển sang (Wi-Fi sang 4G), và lượng dữ liệu đã dùng |
| **Trang web** | Mọi tên miền đã tra cứu, gom theo trang (`googlevideo.com`) hoặc theo tên đầy đủ, kèm số lần và ai tra cứu |
| **Lưu lượng** | Mọi địa chỉ và cổng đã tới (TCP, UDP, ICMP), kèm tên miền phía sau, số kết nối và số byte mỗi chiều |
| **Dòng thời gian** | Toàn bộ lịch sử của một client theo thứ tự: kết nối, đổi IP, thay đổi của quản trị viên, và theo từng giờ các trang web đã dùng và dữ liệu đi đâu |
| **Nhật ký thao tác** | Đăng nhập, mọi thay đổi và thao tác tự động (hết hạn, giới hạn dữ liệu), lọc được theo loại |

Mọi danh sách đều lọc được theo khoảng thời gian, client hoặc nhóm và từ khóa, và tải xuống được dạng CSV (việc tải xuống cũng được ghi lại). Lịch sử vẫn còn khi client bị xóa.

Cách hoạt động:

- **Trang web**: máy chủ trả lời DNS cho các client của nó. Mọi truy vấn DNS ra khỏi tunnel đều bị chuyển hướng về máy chủ (một `DNAT` iptables trong chain `WGUI-DNS`), chuyển tiếp tới máy chủ DNS của chính client và được ghi lại. Câu trả lời không bao giờ bị sửa.
- **DNS mã hóa** (DNS over HTTPS/TLS/QUIC) sẽ che các lượt tra cứu, nên nó bị chặn: cổng 853, cổng 443 tới các DNS công cộng phổ biến (Google, Cloudflare, Quad9, OpenDNS, AdGuard, NextDNS...), và các tên mà trình duyệt và điện thoại dùng để bật nó (`use-application-dns.net` cho Firefox, `mask.icloud.com` cho iCloud Private Relay, `dns.google`...). Khi đó trình duyệt quay về DNS thường.
- **Lưu lượng**: đọc từ bộ theo dõi kết nối của kernel (`conntrack -E`, được trình cài đặt cài sẵn). Kết nối hiện ra khi đóng lại, gom theo giờ.
- **Kết nối** luôn được ghi, dù giám sát bật hay tắt.

Cần biết:

- Chỉ thấy được lưu lượng đi qua VPN. Client split tunnel vẫn hiện các lượt tra cứu, nhưng chỉ hiện phần lưu lượng nó gửi qua máy chủ.
- HTTPS che trang và nội dung: bạn thấy `youtube.com`, không thấy video nào.
- Ứng dụng có DNS mã hóa riêng tới một máy chủ lạ vẫn có thể che lượt tra cứu (hiếm).
- **Loại một client ra** ở **Sửa client → Giám sát**. DNS của nó vẫn được trả lời, chỉ không ghi lại.
- **Người dùng được thông báo** theo mặc định: trang chia sẻ của họ cho biết những gì được ghi và giữ bao lâu (nội dung bạn tự sửa được). Luật bảo vệ dữ liệu cá nhân (ví dụ Nghị định 13/2023 của Việt Nam hoặc GDPR) thường yêu cầu điều này.
- **Thời gian lưu** mặc định 30 ngày (1 đến 3650). Lượt tra cứu và lưu lượng cũ hơn bị xóa mỗi giờ. Lịch sử kết nối và nhật ký hoạt động được giữ 1 năm.
- Khi dịch vụ dừng, nó gỡ chuyển hướng DNS, nên client vẫn tự phân giải tên miền trực tiếp.

### Chặn trang web, địa chỉ và cổng

**Giám sát → Chặn truy cập → Thêm quy tắc**, hoặc nút chặn trên mỗi dòng của tab **Trang web** và **Lưu lượng**. Mỗi dòng một mục:

| Mục | Chặn |
|---|---|
| `facebook.com` (hoặc dán một link) | trang đó và mọi tên miền con (`www.`, `m.`, `graph.facebook.com`...) |
| `*.xyz` | cả một tên miền cấp cao nhất |
| `203.0.113.7`, `10.0.0.0/8`, `[2001:db8::1]:443/tcp` | một địa chỉ hoặc một mạng, có thể kèm một cổng |
| `any:25/tcp` | một cổng ở mọi nơi |

![Giám sát → Chặn truy cập: danh sách quy tắc chặn và cho phép, áp dụng cho ai và đã chặn bao nhiêu lượt](docs/screenshots/vi/blocking.webp)

Mỗi quy tắc áp dụng cho **tất cả thiết bị**, một **nhóm** hoặc **một client**, và là **chặn** hoặc **cho phép**. Cho phép là ngoại lệ: chặn `youtube.com` cho tất cả nhưng cho phép nhóm Marketing. Phạm vi hẹp nhất có quy tắc khớp sẽ quyết định (client, rồi nhóm của nó, rồi tất cả). Trong cùng một phạm vi, mục cụ thể hơn thắng (`mail.google.com` thắng `google.com`).

Cách hoạt động:

- **Trang web** được máy chủ DNS ở trên trả lời bằng địa chỉ rỗng (`0.0.0.0` / `::`), nên ứng dụng thất bại ngay. Cách này chạy dù giám sát bật hay tắt, và với cả client được loại khỏi giám sát (bị lọc nhưng không bị ghi). Hãy giữ bật **Chuyển mọi truy vấn DNS qua máy chủ này** và **Chặn DNS mã hóa** (Cài đặt giám sát → Tùy chọn DNS), nếu không thiết bị đặt máy chủ DNS khác sẽ lách được.
- **Địa chỉ và cổng** bị từ chối trong tường lửa (chain iptables `WGUI-BLOCK`, kiểm tra lưu lượng đi ra từ tunnel). Chúng vẫn có hiệu lực khi dịch vụ dừng hoặc đang khởi động lại.
- Số lượt tra cứu bị chặn được đếm theo từng quy tắc, và khi bật giám sát chúng hiện trong **Trang web** với bộ lọc **Bị chặn**. Mọi quy tắc được thêm hoặc xóa đều có trong nhật ký thao tác. Quy tắc nằm trong bản sao lưu.

Cần biết:

- Chỉ lưu lượng đi qua VPN mới bị lọc. Thiết bị vẫn vào được trang bị chặn bằng cách tắt VPN, qua split tunnel, vào thẳng bằng địa chỉ IP, hoặc qua VPN hay proxy khác.
- Quy tắc không áp dụng cho các địa chỉ IP mà tên miền bị chặn phân giải ra: các trang lớn dùng chung địa chỉ (Cloudflare, Google), chặn một địa chỉ sẽ làm hỏng hàng trăm trang khác.
- Thiết bị đang mở sẵn một trang có thể giữ nó thêm khoảng một phút (câu trả lời được cache và kết nối đang mở).

### Xác thực 2 lớp

**Cài đặt → Tài khoản và bảo mật → Bật xác thực 2 lớp**, quét mã QR bằng ứng dụng xác thực (Google Authenticator, Microsoft Authenticator, 1Password, Bitwarden, Aegis…) và lưu 10 mã khôi phục. Mỗi mã khôi phục dùng được một lần. Mã không dùng lại được, và nhập sai 5 lần sẽ kết thúc lượt đăng nhập. Mất điện thoại? `sudo bash /opt/wireguard-ui/install.sh --reset-password` cũng tắt xác thực 2 lớp.

### Đăng nhập một lần (Google, GitHub, OpenID Connect)

**Cài đặt → Đăng nhập một lần (SSO) → Thêm nhà cung cấp**, đăng ký redirect URL hiện ở đó với nhà cung cấp, dán client ID và secret, rồi liệt kê ai được đăng nhập (địa chỉ email hoặc `@tên-miền-của-bạn`). Chỉ địa chỉ đã xác minh mới được tính. Mỗi người có tài khoản quản trị riêng từ lần đăng nhập đầu, được liệt kê trên cùng trang, nơi bạn có thể xóa. Nếu chạy sau reverse proxy có đổi địa chỉ, hãy đặt **Địa chỉ công khai của trang quản trị này**.

### Số liệu (Prometheus, JSON)

**Cài đặt → Số liệu (Metrics)**: bật các endpoint và tạo token. Sau đó scrape `/api/metrics/prometheus` hoặc đọc `/api/metrics/json` kèm `Authorization: Bearer <token>`. Trang có sẵn cấu hình scrape Prometheus để copy. Các số liệu: `wireguard_interface_up`, `wireguard_configured_peers`, `wireguard_enabled_peers`, `wireguard_connected_peers`, `wireguard_sent_bytes`, `wireguard_received_bytes`, `wireguard_latest_handshake_seconds` (cùng tên với wg-easy), cùng với `wireguard_peer_connected`, `wireguard_peer_quota_bytes` và `wireguard_peer_quota_used_bytes`.

### Link chia sẻ và mã QR

<img src="docs/screenshots/vi/share.webp" alt="Trang chia sẻ mở trên điện thoại: các bước cài, nút tải cấu hình và mã QR" width="300" align="right">

- **Trang chia sẻ** có các tab giống hộp thoại Kết nối: **Điện thoại / File** (mã QR, tải xuống, copy, ảnh QR) và **Windows**, **macOS**, **Linux** với lệnh một dòng. Trên máy tính, trang mở sẵn tab đúng hệ điều hành và tạo lệnh ngay, nên người nhận link chỉ cần dán một lần là kết nối được. Một link chia sẻ tạo được tối đa 20 lệnh, và mỗi lệnh hết hạn không muộn hơn chính link đó.
- **Link dùng 1 lần** chỉ chạy trên trình duyệt đầu tiên mở nó, trong 15 phút, rồi ngừng hoạt động. Bản xem trước link trong ứng dụng chat không làm mất lượt dùng.
- **Lưu mã QR dạng PNG** trong hộp thoại Kết nối và trên trang chia sẻ tải mã QR về thành ảnh.

<br clear="right">

### Ngôn ngữ

Tiếng Anh và tiếng Việt. Ứng dụng theo ngôn ngữ của trình duyệt, đổi được ở menu tài khoản, bảng lệnh hoặc trang đăng nhập.

## Ghi chú bảo mật

- **HTTPS mặc định.**
  - Không có `--domain`, giao diện chạy HTTPS với chứng chỉ tự ký, nên trình duyệt cảnh báo một lần. Có `--domain`, nó nhận chứng chỉ Let's Encrypt được tin cậy qua Caddy (API quản trị của Caddy bị tắt).
  - `--insecure-http` dành cho trường hợp chạy sau proxy của riêng bạn, và giao diện hiện banner đỏ mỗi khi được mở bằng HTTP thường.
- **Bảo vệ đăng nhập.**
  - Mật khẩu được băm bằng scrypt (2^15).
  - Mỗi lần thử được đếm *trước* khi băm, nên gửi song song không vượt được giới hạn: 10 lần mỗi địa chỉ trong 15 phút, IPv6 gom theo /64.
  - Chỉ kiểm tra 4 lượt đăng nhập cùng lúc, và sai nhiều lần với một tên đăng nhập sẽ bị chờ lâu dần thay vì bị khóa.
  - Khi chạy sau proxy, chỉ mục `X-Forwarded-For` ngoài cùng bên phải từ proxy cục bộ mới được tin.
- **Phiên và trang.**
  - Phiên dùng cookie HttpOnly, SameSite=Strict (và Secure khi qua HTTPS), các request ghi dữ liệu cần một header riêng, nên chặn được CSRF.
  - Các trang dùng Content-Security-Policy chặt, và mọi văn bản đều được escape khi hiển thị.
- **Cách ly mạng.**
  - Client của một interface không mở được kết nối tới client của interface khác, trừ khi bạn cho phép (Mạng → (một mạng) → Cài đặt → Truy cập).
  - Client VPN không bao giờ tới được dải địa chỉ metadata của cloud (169.254.0.0/16).
  - "Chặn lưu lượng giữa các client" chặn cả lưu lượng giữa các client trên cùng một interface.
- **Cấu hình không thể bị chèn lén.**
  - Mọi giá trị đều được kiểm tra, kể cả mọi thứ trong bản sao lưu được khôi phục.
  - Giá trị bị ép về một dòng khi ghi, nên không gì chèn thêm được dòng hay hook vào `wg0.conf` hoặc cấu hình client.
  - Hộp thoại khôi phục liệt kê mọi hook shell trong bản sao lưu trước khi bạn xác nhận.
- **Bí mật trên ổ đĩa.**
  - Dữ liệu, khóa, file TLS và WAL của SQLite được tạo với quyền chỉ chủ sở hữu (umask 077).
  - Mật khẩu quản trị được tạo không bao giờ ghi vào log, và `--reset-password` lấy mật khẩu mới từ terminal (`--password -`) hoặc biến môi trường, không bao giờ từ danh sách tiến trình.
- **Client mất quyền thì mất ngay.** Client hết hạn hoặc vượt giới hạn bị gỡ trong vài giây, kể cả ngay sau khi khởi động lại. Link chia sẻ của chúng ngừng hoạt động ngay, và tắt một client cũng thu hồi các link của nó.
- **Quyền quản trị là quyền root.** Ai đăng nhập được thì thực chất có quyền root trên máy chủ, vì lệnh PostUp/PostDown chạy với quyền root. Hãy dùng mật khẩu mạnh.
- **Giữ bí mật như mật khẩu.** Bản sao lưu và mã QR chứa khóa riêng.
- **Link chia sẻ và lệnh cài đặt** là token ngẫu nhiên 192 bit. Chỉ lưu bản băm của chúng. Link dùng 1 lần gắn với trình duyệt đầu tiên bằng cookie. Lệnh cài đặt chỉ dùng được một lần và chỉ bằng POST.
- **Mã xác thực 2 lớp** được kiểm tra với cửa sổ thời gian một bước, không dùng lại được, và mã khôi phục được lưu dạng băm. Bước thứ hai không đặt lại giới hạn số lần đăng nhập, nên không dò mã được.
- **Đăng nhập một lần** dùng luồng authorization code với PKCE và cookie state (không có CSRF đăng nhập), đọc danh tính từ nhà cung cấp qua TLS, và chỉ cho vào các địa chỉ đã xác minh có trong danh sách cho phép. Client secret không bao giờ gửi ngược về trình duyệt.
- **Số liệu** tắt mặc định. Token được lưu dạng băm và so sánh trong thời gian cố định.
- **Giới hạn đã biết.**
  - File tải về của Node.js và Caddy được kiểm tra bằng checksum lấy từ cùng máy chủ HTTPS (không kiểm tra chữ ký). Đặt `WGUI_TARBALL_SHA256` khi cài từ tarball.
  - Bản sao lưu không được mã hóa.
  - Trên hệ thống dùng firewalld, interface WireGuard được đặt vào zone `trusted`.

## Xử lý sự cố

| Hiện tượng | Kiểm tra |
|---|---|
| Client không bao giờ trực tuyến | `51820/udp` đã mở trong tường lửa cloud chưa? **Endpoint** trong Cài đặt có đúng địa chỉ công khai của máy chủ không? |
| Kết nối được nhưng không có internet | Mạng → (một mạng) → Cài đặt → Định tuyến và tường lửa (nâng cao) → *Interface ra internet* phải khớp với `ip route show default` (ví dụ `eth0`, `ens3`) |
| Banner "Interface is down" | `journalctl -u wireguard-ui -n 50` và `systemctl status wg-quick@wg0` |
| Không vào được giao diện | `51821/tcp` đã mở chưa? Với `--domain`, DNS đã trỏ về máy chủ chưa và cổng 80/443 đã mở chưa? |
| Quên mật khẩu | `sudo bash /opt/wireguard-ui/install.sh --reset-password` in ra mật khẩu mới (hoặc thêm `--password <mới>`) |
| Thiết bị dùng cổng ra mất internet | Cổng ra có đang trực tuyến không (trang client của nó)? Nếu chọn không có internet khi cổng ra mất kết nối, đó là hành vi đúng. Xem nhật ký hoạt động |

## Cấu trúc dự án

```
install.sh            trình cài đặt / cập nhật / gỡ cài đặt một lệnh
server/               backend Node.js (không phụ thuộc)
  index.js            điểm khởi chạy
  vpn.js              logic cài đặt và client, áp dụng cấu hình
  system.js           làm việc với wg / wg-quick / systemctl
  wireguard.js        tạo khóa, tạo cấu hình, đọc dump
  collector.js        lấy mẫu lưu lượng, phiên kết nối, giới hạn và hạn dùng
  updates.js          phiên bản WireGuard, kiểm tra và nâng cấp
  totp.js             mã xác thực 2 lớp (RFC 6238)
  sso.js              đăng nhập một lần (Google, GitHub, OpenID Connect)
  metrics.js          số liệu Prometheus và JSON
  firewall.js         quy tắc truy cập cho từng client (chain iptables)
  monitor.js          giám sát: cài đặt, ai là ai, ghi log
  dns.js              máy chủ DNS chuyển tiếp và ghi lại tra cứu
  flows.js            nhật ký kết nối từ sự kiện conntrack
  monitor-net.js      chuyển hướng DNS, chặn DNS mã hóa và chặn địa chỉ (iptables)
  blocking.js         quy tắc chặn: đọc, quy tắc nào thắng, quy tắc tường lửa
  exit.js             cổng ra internet: ai đi qua, quy tắc định tuyến, dự phòng khi mất kết nối
  connect.js          lệnh cài đặt một dòng cho Windows, macOS và Linux
  store.js, db.js     SQLite (node:sqlite): schema và truy vấn
  routes.js, app.js   HTTP API và file tĩnh
  version.js          phiên bản (package.json) và bản dựng (commit git, từ build.json hoặc git)
  routes-monitor.js   API giám sát và xuất CSV
  qr.js               tạo mã QR
  demo.js             WireGuard giả lập + dữ liệu demo
  demo-monitor.js     lịch sử giám sát demo
web/                  mã nguồn giao diện web: React, TypeScript, Tailwind CSS, shadcn/ui (Vite)
public/               giao diện web đã build mà server phục vụ (từ web/, được commit)
test/                 unit test node:test
```

## Giấy phép

[MIT](LICENSE): được tự do dùng, sửa và chia sẻ, kể cả cho mục đích thương mại. Chỉ cần giữ lại thông báo bản quyền.
