# Honey Router tunnel workflow (Vietnamese)

Mỗi router Honeygain dùng một WireGuard interface riêng, ví dụ `wg-honey-r1`, `wg-honey-r2`, `wg-honey-r7`. `wg0` vẫn dành cho quản lý router và không bị API Honey peer thay đổi.

## 1. Tạo server/tunnel và QR Router

1. Trong **Mạng → Thêm mạng**, tạo interface với tên `wg-honey-r7` (tên interface Linux tối đa 15 ký tự), port UDP riêng và subnet không trùng LAN/VPN khác. Với một Router peer, dùng subnet đủ rộng như `10.78.177.1/24`; tránh /30 nếu sẽ thêm nhiều peer.
2. Đặt public endpoint của VPS trong service environment: `WGUI_PUBLIC_HOST=129.221.194.160` hoặc domain. Nếu app đã có `WG_HOST`, endpoint đó cũng được dùng.
3. Tạo client từ card network, đặt tên Router, tải config hoặc quét QR trong WireGuard trên OpenWrt.
4. Mở card `wg-honey-r7` → **Docker routing**.

## 2. Firewall / policy routing

Trước khi setup profile, cấu hình server interface dùng `Table = off` trong `/etc/wireguard/wg-honey-r7.conf` để `wg-quick` không tự sửa main default route. Router peer phải có `AllowedIPs = 0.0.0.0/0` để tunnel có thể mang traffic internet.

Trong Docker Routing:
- Chọn interface `wg-honey-r7` (được lấy từ danh sách interface hệ thống/Watchdog).
- Tạo profile với subnet Docker riêng, bridge riêng và routing table riêng.
- Nhấn **Setup Firewall/Routing** để tạo Docker bridge, policy route, forwarding/NAT và fail-closed unreachable rule.
- Chỉ sau khi profile configured mới tạo container; chọn profile/network tương ứng.

## 3. Quản lý peer trên tunnel độc lập

Card interface không thuộc danh sách managed network có **Manage Router clients**:
- Peer hiện có: chỉnh tên hiển thị và AllowedIPs hoặc xóa peer.
- Peer tạo mới: hệ thống sinh key, lưu private key trong `honey-peers.json` dưới data directory với quyền file 0600, tạo peer trên interface, hiển thị QR và cho tải `.conf`.
- Peer cũ được tạo ngoài UI không có private key client ở VPS, nên không thể dựng lại QR cũ. Tạo peer mới để có key/QR mới.

## Cập nhật ứng dụng trên VPS

Sau khi PR được merge vào `main`, cập nhật bằng:

```bash
sudo bash /opt/wireguard-ui/install.sh
```

Đây là bước cập nhật ứng dụng; không chạy lại installer với `--import` và không xóa cấu hình WireGuard hiện tại. Hãy backup `/etc/wireguard` trước khi thay đổi config tunnel.
