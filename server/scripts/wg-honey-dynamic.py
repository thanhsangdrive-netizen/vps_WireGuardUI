#!/usr/bin/env python3
import os
import re
import sys
import json
import time
import shlex
import shutil
import fcntl
import stat
import tempfile
import subprocess
from pathlib import Path
from datetime import datetime

ROOT = Path(os.environ.get('WG_HONEY_ROOT', '/etc/wireguard'))
RT_TABLES = Path('/etc/iproute2/rt_tables')
# Host uplink is detected from the main IPv4 default route. Optional env overrides
# allow unusual VPS routing; never silently fall back to a stale NIC/gateway.
UPLINK = os.environ.get('WG_HONEY_UPLINK', '').strip()
GATEWAY = os.environ.get('WG_HONEY_GATEWAY', '').strip()
UPLINK_NET = os.environ.get('WG_HONEY_UPLINK_NET', '').strip()
MTU = '1420'


def configure_host_network():
    global UPLINK, GATEWAY, UPLINK_NET
    if UPLINK and GATEWAY and UPLINK_NET:
        if not re.fullmatch(r'[a-zA-Z0-9_.:-]{1,15}', UPLINK):
            raise RuntimeError('WG_HONEY_UPLINK không hợp lệ')
        return
    routes = run(['ip', '-4', 'route', 'show', 'default'], timeout=10)
    if routes.returncode != 0:
        raise RuntimeError('Không đọc được IPv4 default route; đặt WG_HONEY_UPLINK/GATEWAY/UPLINK_NET trong environment')
    candidate = None
    for line in routes.stdout.splitlines():
        parts = line.split()
        if 'default' not in parts or 'dev' not in parts:
            continue
        dev = parts[parts.index('dev') + 1]
        if dev.startswith(('wg-honey-', 'wg0', 'docker', 'br-', 'veth')):
            continue
        gateway = parts[parts.index('via') + 1] if 'via' in parts else ''
        if gateway:
            candidate = (dev, gateway)
            break
    if not candidate:
        raise RuntimeError('Không xác định được uplink/gateway an toàn từ default route; watchdog không sửa route')
    if not UPLINK:
        UPLINK = candidate[0]
    if not GATEWAY:
        GATEWAY = candidate[1]
    if not UPLINK_NET:
        connected = run(['ip', '-4', 'route', 'show', 'dev', UPLINK], timeout=10)
        networks = []
        if connected.returncode == 0:
            for line in connected.stdout.splitlines():
                parts = line.split()
                if not parts or parts[0] == 'default' or '/' not in parts[0]:
                    continue
                if 'scope' in parts and parts[parts.index('scope') + 1] == 'link':
                    networks.append(parts[0])
        if not networks:
            raise RuntimeError(f'Không xác định được connected subnet cho uplink {UPLINK}; đặt WG_HONEY_UPLINK_NET')
        UPLINK_NET = networks[0]
    if not re.fullmatch(r'[a-zA-Z0-9_.:-]{1,15}', UPLINK) or not GATEWAY or '/' not in UPLINK_NET:
        raise RuntimeError('Host uplink configuration không hợp lệ')


def run(args, timeout=30, check=False):
    try:
        p = subprocess.run(args, text=True, stdout=subprocess.PIPE,
                           stderr=subprocess.PIPE, timeout=timeout)
        if check and p.returncode != 0:
            raise RuntimeError((p.stderr or p.stdout or f'failed: {args}').strip())
        return p
    except Exception as exc:
        if check:
            raise
        class Failed:
            returncode = 1
            stdout = ''
            stderr = str(exc)
        return Failed()


def out(args, timeout=15):
    p = run(args, timeout)
    return p.stdout.strip() if p.returncode == 0 else ''


def parse_sections(text):
    sections = []
    current = None
    for raw in text.splitlines():
        m = re.match(r'^\s*\[([^]]+)\]\s*$', raw)
        if m:
            current = {'name': m.group(1).strip(), 'lines': []}
            sections.append(current)
        elif current is not None:
            current['lines'].append(raw)
    return sections


def get_values(lines, key):
    vals = []
    for line in lines:
        m = re.match(r'^\s*' + re.escape(key) + r'\s*=\s*(.*?)\s*$', line, re.I)
        if m:
            vals.append(m.group(1).strip())
    return vals


def parse_config(path):
    text = path.read_text(encoding='utf-8')
    sections = parse_sections(text)
    interfaces = [s for s in sections if s['name'].lower() == 'interface']
    if len(interfaces) != 1:
        raise ValueError(f'{path.name}: cần đúng một [Interface]')
    iface_lines = interfaces[0]['lines']
    values = {}
    for key in ('Address', 'ListenPort', 'Table', 'MTU', 'SaveConfig'):
        vals = get_values(iface_lines, key)
        values[key] = vals[-1] if vals else None
    peer_allowed = []
    for sec in sections:
        if sec['name'].lower() == 'peer':
            for value in get_values(sec['lines'], 'AllowedIPs'):
                peer_allowed.extend(x.strip() for x in value.split(',') if x.strip())
    hooks = {'PostUp': [], 'PostDown': []}
    for key in hooks:
        hooks[key] = get_values(iface_lines, key)
    return {'text': text, 'sections': sections, 'interface_lines': iface_lines,
            'values': values, 'peer_allowed': peer_allowed, 'hooks': hooks}


def router_info(path):
    m = re.fullmatch(r'wg-honey-r([0-9]+)\.conf', path.name)
    if not m:
        raise ValueError(f'Tên file không đúng quy ước: {path.name}')
    n = int(m.group(1))
    x = 170 + n
    addr = f'10.78.{x}.1/30'
    cidr = f'10.78.{x}.0/30'
    peer_ip = f'10.78.{x}.2/32'
    port = 51820 + n
    docker_subnet = f'172.30.{x}.0/24'
    network = f'honey-r{n}'
    bridge = f'br-honey-r{n}'
    table = x
    docker_table = 1000 + x
    docker_priority = 1000 + n
    tunnel_priority = 30000 + n
    return {'n': n, 'iface': f'wg-honey-r{n}', 'x': x, 'address': addr,
            'cidr': cidr, 'peer_ip': peer_ip, 'port': port,
            'docker_subnet': docker_subnet, 'network': network, 'bridge': bridge,
            'table': table, 'docker_table': docker_table,
            'docker_priority': docker_priority, 'tunnel_priority': tunnel_priority}


def load_ui_routing_profile(info, data_dir=None):
    """Return the persisted UI-owned Docker routing profile for this tunnel, if any.

    The UI profile is authoritative for Docker network names, bridge names and
    policy tables. The dynamic watchdog must not infer or recreate a second
    Docker routing layout from the wg-honey-rN interface name.
    """
    base = Path(data_dir or os.environ.get('WGUI_DATA_DIR', '/var/lib/wireguard-ui'))
    profile_file = base / 'honey-routing.json'
    if not profile_file.exists():
        return None
    try:
        profiles = json.loads(profile_file.read_text(encoding='utf-8'))
    except Exception as exc:
        raise ValueError(f'Không đọc được UI Honey routing profile {profile_file}: {exc}')
    if not isinstance(profiles, list):
        raise ValueError(f'{profile_file}: dữ liệu profile phải là một danh sách')
    matches = [p for p in profiles if isinstance(p, dict) and p.get('interfaceName') == info['iface']]
    if not matches:
        return None
    if len(matches) != 1:
        raise ValueError(f'{profile_file}: có nhiều Docker routing profile cho {info["iface"]}')
    profile = matches[0]
    subnet = str(profile.get('subnet') or '')
    try:
        import ipaddress
        network = ipaddress.ip_network(subnet, strict=True)
        if network.version != 4 or network.prefixlen < 16 or network.prefixlen > 29:
            raise ValueError('subnet phải là IPv4 CIDR /16 đến /29')
    except Exception as exc:
        raise ValueError(f'{profile_file}: subnet UI profile không hợp lệ: {exc}')
    bridge = str(profile.get('bridgeName') or '')
    network_name = str(profile.get('networkName') or '')
    if not re.fullmatch(r'[a-zA-Z0-9_.-]{1,15}', bridge):
        raise ValueError(f'{profile_file}: bridgeName UI profile không hợp lệ')
    if not re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}', network_name):
        raise ValueError(f'{profile_file}: networkName UI profile không hợp lệ')
    try:
        table = int(profile.get('table'))
        priority = int(profile.get('priority'))
    except (TypeError, ValueError):
        raise ValueError(f'{profile_file}: table/priority UI profile không hợp lệ')
    if not 1 <= table <= 32766 or not 1 <= priority <= 32764:
        raise ValueError(f'{profile_file}: table/priority UI profile nằm ngoài giới hạn')
    return profile


def config_paths():
    return sorted(p for p in ROOT.glob('wg-honey-r*.conf')
                  if re.fullmatch(r'wg-honey-r[0-9]+\.conf', p.name))


def immutable(path):
    p = run(['lsattr', '-d', str(path)], timeout=5)
    flags = p.stdout.split()[0] if p.returncode == 0 and p.stdout.split() else ''
    return 'i' in flags


def backup_file(path, suffix='dynamic'):
    stamp = datetime.now().strftime('%Y%m%d-%H%M%S-%f')
    backup = path.with_name(path.name + f'.bak-{suffix}-{stamp}')
    shutil.copy2(path, backup)
    return backup


def write_atomic(path, content, old_stat):
    fd, tmp = tempfile.mkstemp(prefix='.' + path.name + '.', dir=str(path.parent))
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            f.write(content)
            f.flush()
            os.fsync(f.fileno())
        os.chmod(tmp, stat.S_IMODE(old_stat.st_mode))
        os.chown(tmp, old_stat.st_uid, old_stat.st_gid)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def ip_rule_rows():
    return out(['ip', '-4', 'rule', 'show']).splitlines()


def used_priorities():
    used = set()
    for line in ip_rule_rows():
        m = re.match(r'\s*(\d+):', line)
        if m:
            used.add(int(m.group(1)))
    return used


def choose_priority(preferred, low, high, source, table):
    rows = ip_rule_rows()
    for line in rows:
        if f'from {source}' in line and (f'lookup {table}' in line or f'table {table}' in line):
            m = re.match(r'\s*(\d+):', line)
            if m:
                return int(m.group(1))
    used = used_priorities()
    if preferred not in used and low <= preferred <= high:
        return preferred
    for p in range(low, high + 1):
        if p not in used:
            return p
    raise RuntimeError(f'Không còn priority trống trong khoảng {low}-{high}')


def config_collisions(path, info):
    errors = []
    for other in config_paths():
        if other == path:
            continue
        try:
            oi = router_info(other)
            oc = parse_config(other)
        except Exception:
            continue
        if oc['values'].get('ListenPort') == str(info['port']):
            errors.append(f'ListenPort {info["port"]} trùng với {other.name}')
        if oi['x'] == info['x']:
            errors.append(f'Mạng 10.78.{info["x"]}.0/30 và routing table {info["table"]} trùng với {other.name}')
    return errors


def canonical_hooks(info):
    n = info['n']
    x = info['x']
    iface = info['iface']
    cidr = info['cidr']
    table = info['table']
    tprio = choose_priority(info['tunnel_priority'], 30000, 32750, cidr, table)
    up = [
        'sysctl -w net.ipv4.ip_forward=1',
        f'ip rule add priority {tprio} from {cidr} table {table}',
        f'ip route replace default via {GATEWAY} dev {UPLINK} table {table}',
        f'ip route replace {UPLINK_NET} dev {UPLINK} table {table}',
        f'ip route replace {cidr} dev {iface} table {table}',
        f'iptables -A FORWARD -i {iface} -j ACCEPT',
        f'iptables -A FORWARD -o {iface} -j ACCEPT',
        f'iptables -t nat -A POSTROUTING -s {cidr} -o {UPLINK} -j MASQUERADE',
    ]
    down = [
        f'ip rule del priority {tprio} from {cidr} table {table} 2>/dev/null || true',
        f'ip route del default via {GATEWAY} dev {UPLINK} table {table} 2>/dev/null || true',
        f'ip route del {UPLINK_NET} dev {UPLINK} table {table} 2>/dev/null || true',
        f'ip route del {cidr} dev {iface} table {table} 2>/dev/null || true',
        f'iptables -D FORWARD -i {iface} -j ACCEPT 2>/dev/null || true',
        f'iptables -D FORWARD -o {iface} -j ACCEPT 2>/dev/null || true',
        f'iptables -t nat -D POSTROUTING -s {cidr} -o {UPLINK} -j MASQUERADE 2>/dev/null || true',
    ]
    return tprio, up, down


def strip_existing_honey_hooks(command, key, info):
    """Keep WireGuard UI firewall hooks, but remove prior Honey route hooks before regenerating them."""
    iface = info['iface']
    cidr = info['cidr']
    table = info['table']
    kept = []
    for part in str(command).split(';'):
        part = part.strip()
        if not part:
            continue
        honey = False
        if key == 'PostUp':
            honey = (
                part == 'sysctl -w net.ipv4.ip_forward=1'
                or (part.startswith('ip rule add priority ') and f'from {cidr} table {table}' in part)
                or (part.startswith('ip route replace default via ') and f'table {table}' in part)
                or (part.startswith('ip route replace ') and f'{cidr} dev {iface} table {table}' in part)
                or (part.startswith('ip route replace ') and f'table {table}' in part and UPLINK_NET in part)
                or part == f'iptables -A FORWARD -i {iface} -j ACCEPT'
                or part == f'iptables -A FORWARD -o {iface} -j ACCEPT'
                or part == f'iptables -t nat -A POSTROUTING -s {cidr} -o {UPLINK} -j MASQUERADE'
            )
        else:
            honey = (
                (part.startswith('ip rule del priority ') and f'from {cidr} table {table}' in part)
                or (part.startswith('ip route del default via ') and f'table {table}' in part)
                or (part.startswith('ip route del ') and f'{cidr} dev {iface} table {table}' in part)
                or (part.startswith('ip route del ') and f'table {table}' in part and UPLINK_NET in part)
                or part == f'iptables -D FORWARD -i {iface} -j ACCEPT 2>/dev/null || true'
                or part == f'iptables -D FORWARD -o {iface} -j ACCEPT 2>/dev/null || true'
                or part == f'iptables -t nat -D POSTROUTING -s {cidr} -o {UPLINK} -j MASQUERADE 2>/dev/null || true'
            )
        if not honey:
            kept.append(part)
    return kept


def normalize_new(path, force=False):
    info = router_info(path)
    ui_profile = load_ui_routing_profile(info)
    if ui_profile:
        if force:
            raise RuntimeError(f'{path.name}: Docker routing đang do WireGuard UI quản lý; Dynamic Watchdog không được ghi đè cấu hình này')
        return False
    if not force and info['n'] < 6 and '# WGUI-Honey-managed' not in path.read_text(encoding='utf-8'):
        return False
    data = parse_config(path)
    v = data['values']
    errors = config_collisions(path, info)
    if errors:
        raise RuntimeError('; '.join(errors))
    current_addresses = [x.strip() for x in (v.get('Address') or '').split(',') if x.strip()]
    if current_addresses and info['address'] not in current_addresses and info['cidr'] not in current_addresses:
        raise RuntimeError(f'{path.name}: Address hiện tại không khớp subnet Honey {info["cidr"]}; từ chối tự đổi')
    if v.get('ListenPort') not in (None, str(info['port'])):
        raise RuntimeError(f'{path.name}: ListenPort đang là {v["ListenPort"]}, cần {info["port"]}; không tự đổi vì có thể làm client mất kết nối')

    _, up, down = canonical_hooks(info)
    known_prefixes = ('sysctl ', 'ip route ', 'ip -4 route ', 'ip rule ', 'ip -4 rule ', 'iptables ')
    preserved_hooks = {'PostUp': [], 'PostDown': []}
    for key in ('PostUp', 'PostDown'):
        for command in data['hooks'][key]:
            if not command.startswith(known_prefixes):
                raise RuntimeError(f'{path.name}: hook tùy chỉnh chưa được tự động thay thế: {key} = {command[:160]}')
            for part in strip_existing_honey_hooks(command, key, info):
                if part not in preserved_hooks[key]:
                    preserved_hooks[key].append(part)

    fixed_addresses = list(dict.fromkeys(info['address'] if x == info['cidr'] else x for x in current_addresses))
    if info['address'] not in fixed_addresses:
        fixed_addresses.insert(0, info['address'])

    result = []
    in_interface = False
    interface_seen = False
    inserted_hooks = False
    seen_keys = set()
    for raw in data['text'].splitlines():
        sm = re.match(r'^\s*\[([^]]+)\]\s*$', raw)
        if sm:
            if in_interface and not inserted_hooks:
                result.extend(f'PostUp = {c}' for c in preserved_hooks['PostUp'])
                result.extend(f'PostDown = {c}' for c in preserved_hooks['PostDown'])
                result.extend(f'PostUp = {c}' for c in up)
                result.extend(f'PostDown = {c}' for c in down)
                inserted_hooks = True
            in_interface = sm.group(1).strip().lower() == 'interface'
            if in_interface:
                interface_seen = True
            result.append(raw)
            continue
        if in_interface:
            m = re.match(r'^\s*(Address|ListenPort|Table|MTU|SaveConfig|PostUp|PostDown)\s*=.*$', raw, re.I)
            if m:
                key = m.group(1).lower()
                if key in ('postup', 'postdown'):
                    continue
                if key in seen_keys:
                    continue
                seen_keys.add(key)
                if key == 'address':
                    result.append('Address = ' + ', '.join(fixed_addresses))
                elif key == 'listenport':
                    result.append(f'ListenPort = {info["port"]}')
                elif key == 'table':
                    result.append('Table = off')
                elif key == 'mtu':
                    result.append(f'MTU = {MTU}')
                elif key == 'saveconfig':
                    result.append('SaveConfig = false')
                continue
        result.append(raw)

    if in_interface and not inserted_hooks:
        result.extend(f'PostUp = {c}' for c in preserved_hooks['PostUp'])
        result.extend(f'PostDown = {c}' for c in preserved_hooks['PostDown'])
        result.extend(f'PostUp = {c}' for c in up)
        result.extend(f'PostDown = {c}' for c in down)
    if not interface_seen:
        raise RuntimeError(f'{path.name}: thiếu [Interface]')

    required = [
        ('address', 'Address = ' + ', '.join(fixed_addresses)),
        ('listenport', f'ListenPort = {info["port"]}'),
        ('table', 'Table = off'),
        ('mtu', f'MTU = {MTU}'),
        ('saveconfig', 'SaveConfig = false'),
    ]
    header = next(i for i, line in enumerate(result) if re.match(r'^\s*\[Interface\]\s*$', line, re.I))
    for key, line in required:
        if key not in seen_keys:
            result.insert(header + 1, line)
            header += 1
    new_text = '\n'.join(result).rstrip() + '\n'
    if new_text == data['text']:
        print(f'GUARD: {info["iface"]} đã theo mẫu chuẩn; không cần sửa.')
        return False
    if immutable(path):
        raise RuntimeError(f'{path.name} đang immutable; không tự bỏ khóa chattr +i')
    backup = backup_file(path, 'preflight-fix')
    old = path.stat()
    write_atomic(path, new_text, old)
    print(f'FIX: đã chuẩn hóa {info["iface"]}; backup: {backup}')
    print(f'FIX: Address={info["address"]}, ListenPort={info["port"]}, Table=off, MTU={MTU}, hooks Honey đã cập nhật.')
    return True


def guard(iface):
    if not re.fullmatch(r'wg-honey-r[0-9]+', iface):
        return 0
    path = ROOT / (iface + '.conf')
    if not path.is_file():
        print(f'GUARD: không có {path}; để Preflight kiểm tra.')
        return 0
    info = router_info(path)
    text = path.read_text(encoding='utf-8')
    managed = '# WGUI-Honey-managed' in text
    if info['n'] < 6 and not managed:
        print(f'GUARD: giữ nguyên cấu hình legacy {iface}; Preflight sẽ kiểm tra, không tự viết lại R1/R2/R5.')
        return 0
    data = parse_config(path)
    if info['peer_ip'] not in data['peer_allowed']:
        print(f'WAIT: {iface} chưa có peer Router với AllowedIPs {info["peer_ip"]}; không tự tạo peer/key.')
        return 0
    normalize_new(path)
    return 0


def table_names():
    mapping = {}
    try:
        for line in RT_TABLES.read_text().splitlines():
            s = line.split('#', 1)[0].split()
            if len(s) >= 2:
                try:
                    mapping[s[1]] = int(s[0])
                except ValueError:
                    pass
    except Exception:
        pass
    return mapping


def rule_matches(source, table):
    aliases = table_names()
    for line in ip_rule_rows():
        if f'from {source}' not in line:
            continue
        m = re.search(r'\b(?:lookup|table)\s+(\S+)', line)
        if not m:
            continue
        val = m.group(1)
        try:
            actual = int(val)
        except ValueError:
            actual = aliases.get(val)
        if actual == int(table):
            return True
    return False


def ensure_rule(source, table, preferred, low, high):
    rows = ip_rule_rows()
    for line in rows:
        if f'from {source}' in line:
            m = re.search(r'\b(?:lookup|table)\s+(\S+)', line)
            if m:
                val = m.group(1)
                aliases = table_names()
                try:
                    actual = int(val)
                except ValueError:
                    actual = aliases.get(val)
                if actual == int(table):
                    return
                raise RuntimeError(f'Policy rule {source} đang trỏ nhầm bảng: {line}')
    prio = choose_priority(preferred, low, high, source, table)
    run(['ip', '-4', 'rule', 'add', 'priority', str(prio), 'from', source, 'table', str(table)], check=True)
    print(f'REPAIR: thêm ip rule priority {prio} from {source} table {table}')


def iptables_has(args):
    return run(['iptables'] + args, timeout=10).returncode == 0


def ensure_iptables(check_args, add_args):
    if not iptables_has(check_args):
        run(['iptables'] + add_args, timeout=15, check=True)
        print('REPAIR: iptables ' + ' '.join(add_args))


def main_default_safe():
    d = out(['ip', '-4', 'route', 'show', 'table', 'main', 'default'])
    return bool(d) and f'via {GATEWAY}' in d and f'dev {UPLINK}' in d and 'wg-honey-' not in d


def ensure_uplink(info):
    if not main_default_safe():
        raise RuntimeError('Default route table main không còn là via 10.0.0.1 dev enp0s6; từ chối tự sửa để bảo vệ VPS/SSH')
    iface, x, cidr = info['iface'], info['x'], info['cidr']
    run(['ip', '-4', 'route', 'replace', 'default', 'via', GATEWAY, 'dev', UPLINK, 'table', str(x)], check=True)
    run(['ip', '-4', 'route', 'replace', UPLINK_NET, 'dev', UPLINK, 'table', str(x)], check=True)
    run(['ip', '-4', 'route', 'replace', cidr, 'dev', iface, 'table', str(x)], check=True)
    ensure_rule(cidr, x, info['tunnel_priority'], 30000, 32750)
    ensure_iptables(['-C', 'FORWARD', '-i', iface, '-j', 'ACCEPT'], ['-A', 'FORWARD', '-i', iface, '-j', 'ACCEPT'])
    ensure_iptables(['-C', 'FORWARD', '-o', iface, '-j', 'ACCEPT'], ['-A', 'FORWARD', '-o', iface, '-j', 'ACCEPT'])
    ensure_iptables(['-t', 'nat', '-C', 'POSTROUTING', '-s', cidr, '-o', UPLINK, '-j', 'MASQUERADE'],
                    ['-t', 'nat', '-A', 'POSTROUTING', '-s', cidr, '-o', UPLINK, '-j', 'MASQUERADE'])


def docker_network_info(info):
    p = run(['docker', 'network', 'inspect', info['network']], timeout=12)
    if p.returncode != 0:
        return None, 'Docker network chưa tồn tại'
    try:
        obj = json.loads(p.stdout)[0]
        cfg = (obj.get('IPAM', {}).get('Config') or [{}])[0]
        subnet = cfg.get('Subnet')
        opts = obj.get('Options') or {}
        bridge = opts.get('com.docker.network.bridge.name')
        driver = obj.get('Driver')
        if driver != 'bridge':
            return None, f'Docker network driver phải là bridge (hiện tại: {driver})'
        if subnet != info['docker_subnet']:
            return None, f'Subnet phải là {info["docker_subnet"]} (hiện tại: {subnet})'
        if bridge != info['bridge']:
            return None, f'Bridge phải là {info["bridge"]} (hiện tại: {bridge})'
        return obj, None
    except Exception as exc:
        return None, f'Không đọc được Docker network: {exc}'


def docker_route_health(info):
    obj, err = docker_network_info(info)
    if err:
        return False, err
    if run(['ip', 'link', 'show', 'dev', info['bridge']]).returncode != 0:
        return False, f'thiếu bridge {info["bridge"]}'
    route = out(['ip', '-4', 'route', 'show', 'table', str(info['docker_table'])])
    if not any(line.startswith('default ') and f'dev {info["iface"]}' in line for line in route.splitlines()):
        return False, f'thiếu default route dev {info["iface"]} table {info["docker_table"]}'
    if not rule_matches(info['docker_subnet'], info['docker_table']):
        return False, f'thiếu policy rule from {info["docker_subnet"]} lookup {info["docker_table"]}'
    b, w, subnet = info['bridge'], info['iface'], info['docker_subnet']
    checks = [
        ['-C', 'DOCKER-USER', '-i', b, '-o', w, '-s', subnet, '-j', 'ACCEPT'],
        ['-C', 'DOCKER-USER', '-i', w, '-o', b, '-d', subnet, '-m', 'conntrack', '--ctstate', 'RELATED,ESTABLISHED', '-j', 'ACCEPT'],
        ['-t', 'mangle', '-C', 'FORWARD', '-i', b, '-o', w, '-p', 'tcp', '--tcp-flags', 'SYN,RST', 'SYN', '-j', 'TCPMSS', '--set-mss', '1380'],
        ['-t', 'mangle', '-C', 'FORWARD', '-i', w, '-o', b, '-p', 'tcp', '--tcp-flags', 'SYN,RST', 'SYN', '-j', 'TCPMSS', '--set-mss', '1380'],
    ]
    for rule in checks:
        if not iptables_has(rule):
            return False, 'thiếu firewall/MSS rule: ' + ' '.join(rule)
    return True, 'routing Docker đầy đủ'


def make_routing_script(info):
    n, wg, br = info['n'], info['iface'], info['bridge']
    subnet, table = info['docker_subnet'], info['docker_table']
    priority = info['docker_priority']
    rows = ip_rule_rows()
    for line in rows:
        if re.match(rf'\s*{priority}:', line) and f'from {subnet}' not in line:
            used = used_priorities()
            for candidate in range(1100, 30000):
                if candidate not in used:
                    priority = candidate
                    break
            else:
                raise RuntimeError('Không còn priority trống cho Docker policy rule')
            break
    script = f'''#!/usr/bin/env bash
# Managed-by-wg-honey-dynamic-watchdog
set -Eeuo pipefail
WG="{wg}"
BR="{br}"
SUBNET="{subnet}"
TABLE="{table}"
PRIORITY="{priority}"

for i in $(seq 1 60); do
    ip link show "$WG" >/dev/null 2>&1 &&
    ip link show "$BR" >/dev/null 2>&1 &&
    iptables -nL DOCKER-USER >/dev/null 2>&1 && break
    sleep 2
done
ip link show "$WG" >/dev/null
ip link show "$BR" >/dev/null
iptables -nL DOCKER-USER >/dev/null

ip -4 route replace default dev "$WG" table "$TABLE"
if ! ip -4 rule show | grep -Fq "from $SUBNET lookup $TABLE"; then
    if ip -4 rule show | grep -Fq "from $SUBNET"; then
        echo "ERROR: subnet đang có policy rule trỏ bảng khác" >&2
        exit 1
    fi
    ip -4 rule add priority "$PRIORITY" from "$SUBNET" table "$TABLE"
fi

iptables -C DOCKER-USER -i "$BR" -o "$WG" -s "$SUBNET" -j ACCEPT 2>/dev/null || \\
iptables -I DOCKER-USER 1 -i "$BR" -o "$WG" -s "$SUBNET" -j ACCEPT
iptables -C DOCKER-USER -i "$WG" -o "$BR" -d "$SUBNET" -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT 2>/dev/null || \\
iptables -I DOCKER-USER 1 -i "$WG" -o "$BR" -d "$SUBNET" -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT
iptables -t mangle -C FORWARD -i "$BR" -o "$WG" -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --set-mss 1380 2>/dev/null || \\
iptables -t mangle -I FORWARD 1 -i "$BR" -o "$WG" -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --set-mss 1380
iptables -t mangle -C FORWARD -i "$WG" -o "$BR" -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --set-mss 1380 2>/dev/null || \\
iptables -t mangle -I FORWARD 1 -i "$WG" -o "$BR" -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --set-mss 1380

echo "Honey-R{n} dynamic routing restored."
'''
    return script, priority


def install_dynamic_routing(info):
    obj, err = docker_network_info(info)
    if err:
        print(f'WAIT: {info["network"]}: {err}; chưa tạo routing service.')
        return False
    script_path = Path(f'/usr/local/sbin/honey-r{info["n"]}-routing.sh')
    unit_path = Path(f'/etc/systemd/system/honey-r{info["n"]}-routing.service')
    script, priority = make_routing_script(info)
    if script_path.exists() and 'Managed-by-wg-honey-dynamic-watchdog' not in script_path.read_text(errors='ignore'):
        backup_file(script_path, 'before-dynamic')
    if unit_path.exists() and 'Managed by WG Honey Dynamic Watchdog' not in unit_path.read_text(errors='ignore'):
        backup_file(unit_path, 'before-dynamic')
    script_path.write_text(script)
    script_path.chmod(0o750)
    unit = f'''# Managed by WG Honey Dynamic Watchdog
[Unit]
Description=Restore Honey-R{info['n']} Docker policy routing and firewall
Wants=network-online.target
After=network-online.target docker.service wg-quick@{info['iface']}.service
Requires=docker.service wg-quick@{info['iface']}.service

[Service]
Type=oneshot
ExecStart={script_path}
RemainAfterExit=yes

[Install]
WantedBy=multi-user.target
'''
    unit_path.write_text(unit)
    run(['systemctl', 'daemon-reload'], check=True)
    run(['systemctl', 'enable', unit_path.name], check=True)
    print(f'DYNAMIC: đã tạo/cập nhật {unit_path.name}; table={info["docker_table"]}, priority={priority}')
    return True


def service_enabled(unit):
    return run(['systemctl', 'is-enabled', unit], timeout=8).returncode == 0


def service_active(unit):
    return out(['systemctl', 'is-active', unit], 8) == 'active'


def start_or_repair_route_service(info, allow_generate=False):
    unit = f'honey-r{info["n"]}-routing.service'
    unit_path = Path('/etc/systemd/system') / unit
    network_obj, network_error = docker_network_info(info)
    if network_error:
        print(f'WAIT: {info["iface"]}: {network_error}')
        return
    if allow_generate:
        install_dynamic_routing(info)
    elif not unit_path.exists():
        print(f'WARN: chưa có {unit}; không tự tạo cho router legacy.')
        return
    healthy, reason = docker_route_health(info)
    if healthy:
        print(f'ROUTING HEALTH: PASS {info["iface"]} ({reason})')
        return
    if not service_enabled(unit):
        print(f'WARN: {unit} chưa enabled; không tự bật router legacy. Lý do: {reason}')
        return
    action = 'restart' if service_active(unit) else 'start'
    print(f'REPAIR: {info["iface"]} Docker routing không đầy đủ: {reason}; {action} {unit}')
    p = run(['systemctl', action, unit], timeout=180)
    if p.returncode != 0:
        print(f'ERROR: {unit} {action} thất bại: {(p.stdout + p.stderr)[-1500:]}')
        return
    healthy, reason = docker_route_health(info)
    print(f'ROUTING HEALTH: {"PASS" if healthy else "FAIL"} {info["iface"]} ({reason})')


def preflight_one(path):
    errors = []
    try:
        info = router_info(path)
        data = parse_config(path)
    except Exception as exc:
        return [str(exc)]
    v = data['values']
    expected = {
        'Address': info['address'],
        'ListenPort': str(info['port']),
        'Table': 'off',
    }
    for key, value in expected.items():
        if v.get(key) != value:
            errors.append(f'{path.name}: {key} phải là {value} (hiện tại: {v.get(key)!r})')
    if v.get('MTU') != MTU:
        errors.append(f'{path.name}: MTU phải là {MTU} (hiện tại: {v.get("MTU")!r})')
    # Server-side peer AllowedIPs is the router tunnel /32. The client's
    # 0.0.0.0/0 belongs on the client and is not required in this server config.
    errors.extend(config_collisions(path, info))

    # A persisted UI profile owns Docker routing for this tunnel. In that mode,
    # the watchdog restores only the server-side tunnel route/firewall below;
    # it must not demand the legacy PostUp/PostDown Docker table hooks.
    try:
        ui_profile = load_ui_routing_profile(info)
    except Exception as exc:
        errors.append(f'{path.name}: không xác định được routing owner: {exc}')
        return errors
    if ui_profile:
        for key in ('PostUp', 'PostDown'):
            if not data['hooks'][key]:
                errors.append(f'{path.name}: thiếu {key} hook do cấu hình WireGuard UI quản lý')
        return errors

    for key in ('PostUp', 'PostDown'):
        cmds = data['hooks'][key]
        if not cmds:
            errors.append(f'{path.name}: thiếu {key}')
            continue
        default_count = 0
        rule_count = 0
        for command in cmds:
            if re.search(r'\bip\s+(?:-4\s+)?route\b', command):
                default = bool(re.search(r'\b(?:default|0\.0\.0\.0/0)\b', command))
                tm = re.search(r'\btable\s+(\S+)', command)
                if not tm:
                    errors.append(f'{path.name}: {key} default route thiếu table: {command}' if default else f'{path.name}: {key} ip route thiếu table: {command}')
                    continue
                try:
                    table = int(tm.group(1))
                except ValueError:
                    table = -1
                if table != info['table']:
                    errors.append(f'{path.name}: {key} route phải dùng table {info["table"]}: {command}')
                if default:
                    default_count += 1
                    if re.search(r'\bdev\s+wg-honey-r', command):
                        errors.append(f'{path.name}: {key} default route trỏ trực tiếp vào WG tunnel; không dùng trong uplink table: {command}')
                    if f'via {GATEWAY}' not in command or f'dev {UPLINK}' not in command:
                        errors.append(f'{path.name}: {key} default route phải đi qua {GATEWAY} dev {UPLINK}: {command}')
            if re.search(r'\bip\s+(?:-4\s+)?rule\b', command):
                rule_count += 1
                if f'from {info["cidr"]}' not in command or not re.search(r'\btable\s+' + str(info['table']) + r'\b', command):
                    errors.append(f'{path.name}: {key} policy rule phải from {info["cidr"]} table {info["table"]}: {command}')
            refs = set(re.findall(r'\bwg-honey-r\d+\b', command))
            for ref in refs:
                if ref != info['iface']:
                    errors.append(f'{path.name}: {key} tham chiếu nhầm tunnel {ref}: {command}')
        if default_count < 1:
            errors.append(f'{path.name}: {key} thiếu default route trong bảng {info["table"]}')
        if rule_count < 1:
            errors.append(f'{path.name}: {key} thiếu policy rule from {info["cidr"]} table {info["table"]}')

    up = '\n'.join(data['hooks']['PostUp'])
    down = '\n'.join(data['hooks']['PostDown'])
    for needle, desc in [
        (f'iptables -A FORWARD -i {info["iface"]}', 'FORWARD ingress'),
        (f'iptables -A FORWARD -o {info["iface"]}', 'FORWARD egress'),
        (f'-s {info["cidr"]} -o {UPLINK} -j MASQUERADE', 'NAT MASQUERADE'),
    ]:
        if needle not in up:
            errors.append(f'{path.name}: PostUp thiếu {desc}')
    for needle, desc in [
        (f'iptables -D FORWARD -i {info["iface"]}', 'FORWARD ingress cleanup'),
        (f'iptables -D FORWARD -o {info["iface"]}', 'FORWARD egress cleanup'),
        (f'-s {info["cidr"]} -o {UPLINK} -j MASQUERADE', 'NAT MASQUERADE cleanup'),
    ]:
        if needle not in down:
            errors.append(f'{path.name}: PostDown thiếu {desc}')
    return errors


def fix_and_start(iface):
    if not re.fullmatch(r'wg-honey-r[1-9][0-9]{0,2}', iface):
        raise RuntimeError('Chỉ cho phép sửa wg-honey-rN; wg0/wg1 được bảo vệ')
    path = ROOT / (iface + '.conf')
    if not path.is_file():
        raise RuntimeError(f'Không tìm thấy cấu hình {path}')
    info = router_info(path)
    if info['n'] > 250:
        raise RuntimeError('Router number vượt giới hạn')
    if load_ui_routing_profile(info):
        print('FIX BLOCKED: profile Docker này do WireGuard UI quản lý; không tự chuẩn hóa/restart tunnel từ Dynamic Watchdog.')
        return 1

    unit = f'wg-quick@{iface}.service'
    print(f'=== 1/4 CHECK TRƯỚC: {iface} ===')
    initial_errors = preflight_one(path)
    if initial_errors:
        print(f'CHECK: phát hiện {len(initial_errors)} mục cần sửa.')
        for error in initial_errors:
            print(' - ' + error)
    else:
        print('CHECK: config Preflight đang PASS.')

    print(f'=== 2/4 FIX CONFIG: {iface} ===')
    changed = normalize_new(path, force=True)
    errors = preflight_one(path)
    if errors:
        print(f'FIX FAILED: Preflight sau sửa vẫn còn {len(errors)} lỗi; chưa restart service.')
        for error in errors:
            print(' - ' + error)
        return 1
    print('FIX PASS: cấu hình trên đĩa đã đạt Preflight.')

    stripped = run(['wg-quick', 'strip', iface], timeout=20)
    if stripped.returncode != 0:
        print(f'FIX FAILED: wg-quick strip không hợp lệ: {(stripped.stderr or stripped.stdout).strip()}')
        return 1

    try:
        run(['systemctl', 'enable', unit], timeout=30, check=True)
        run(['systemctl', 'reset-failed', unit], timeout=15, check=True)
    except Exception as exc:
        print(f'RESTART PREP FAILED: không chuẩn bị được {unit}: {exc}')
        return 1

    print(f'=== 3/4 RESTART: {unit} ===')
    restarted = run(['systemctl', 'restart', unit], timeout=180)
    if restarted.returncode != 0:
        print(f'RESTART FAILED: {unit}: {(restarted.stderr or restarted.stdout).strip()}')
        status = run(['systemctl', 'status', unit, '--no-pager', '-l'], timeout=20)
        journal = run(['journalctl', '-u', unit, '-n', '60', '--no-pager', '-o', 'short-iso'], timeout=20)
        if status.stdout or status.stderr:
            print('--- systemctl status ---')
            print((status.stdout or status.stderr)[-5000:])
        if journal.stdout or journal.stderr:
            print('--- journalctl (last 60 lines) ---')
            print((journal.stdout or journal.stderr)[-9000:])
        print('--- config Preflight after restart failure ---')
        after_errors = preflight_one(path)
        if after_errors:
            for error in after_errors:
                print(' - ' + error)
        else:
            print('Preflight config vẫn PASS; lỗi nằm ở systemd/wg-quick hook. Xem status/journal ở trên.')
        return 1

    print(f'=== 4/4 CHECK SAU RESTART: {iface} ===')
    failures = []
    post_errors = preflight_one(path)
    if post_errors:
        failures.extend('POST-CHECK PREFLIGHT: ' + error for error in post_errors)

    active = run(['systemctl', 'is-active', '--quiet', unit], timeout=15)
    if active.returncode != 0:
        failures.append(f'{unit} chưa ở trạng thái active.')
        status = run(['systemctl', 'status', unit, '--no-pager', '-l'], timeout=20)
        if status.stdout or status.stderr:
            print('--- systemctl status ---')
            print((status.stdout or status.stderr)[-5000:])
        journal = run(['journalctl', '-u', unit, '-n', '60', '--no-pager', '-o', 'short-iso'], timeout=20)
        if journal.stdout or journal.stderr:
            print('--- journalctl (last 60 lines) ---')
            print((journal.stdout or journal.stderr)[-9000:])

    link = run(['ip', 'link', 'show', 'dev', iface], timeout=15)
    if link.returncode != 0:
        failures.append(f'Interface {iface} không xuất hiện trong ip link.')

    wg_state = run(['wg', 'show', iface], timeout=15)
    if wg_state.returncode != 0:
        failures.append(f'wg show không đọc được interface {iface}: {(wg_state.stderr or wg_state.stdout).strip()}')

    if failures:
        print(f'POST-CHECK FAILED: {iface}')
        for failure in failures:
            print(' - ' + failure)
        return 1

    current = parse_config(path)
    print(f'POST-CHECK PASS: {iface}; systemd active, interface tồn tại, wg show OK, Preflight PASS.')
    if info['peer_ip'] not in current['peer_allowed']:
        print(f'NOTE: chưa có peer Router {info["peer_ip"]}; tunnel đã chạy nhưng chưa có traffic. Tạo Client/Peer R1.')
    if changed:
        print('Backup config được lưu cạnh file WireGuard.')
    return 0

def preflight(requested=None):
    if requested and not requested.startswith('wg-honey-r'):
        return 0
    paths = config_paths()
    if not paths:
        print('PREFLIGHT ERROR: không tìm thấy wg-honey-r<number>.conf')
        return 1
    selected = [p for p in paths if requested is None or p.stem == requested]
    if requested and not selected:
        print(f'PREFLIGHT FAILED: chưa có cấu hình {requested}.conf')
        return 1
    failed = False
    for path in selected:
        errors = preflight_one(path)
        if errors:
            failed = True
            print(f'WIREGUARD PREFLIGHT: FAILED {path.stem}')
            for e in errors:
                print(' - ' + e)
        else:
            print(f'WIREGUARD PREFLIGHT: PASS {path.stem}')
    if failed:
        return 1
    print('Preflight kiểm tra độc lập từng router; cấu hình lỗi của router mới không chặn router khác.')
    return 0


def ensure_server_side(info):
    if run(['ip', 'link', 'show', 'dev', info['iface']]).returncode != 0:
        print(f'SKIP: {info["iface"]} chưa có interface; chưa sửa server-side route.')
        return
    ensure_uplink(info)


def watchdog(dry=False):
    lock_path = '/run/wg-honey-watchdog.lock'
    with open(lock_path, 'w') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print('Watchdog đang chạy; bỏ qua lượt này.')
            return 0
        files = config_paths()
        if not files:
            print('Không tìm thấy wg-honey-r<number>.conf.')
            return 0
        print(f'Phát hiện {len(files)} Honey WireGuard config.')
        for path in files:
            iface = path.stem
            try:
                info = router_info(path)
                if dry:
                    print(f'DRY-RUN: chỉ audit {iface}; không sửa config/route/service.')
                else:
                    guard(iface)
                # Only the server-side router /32 belongs in this peer's AllowedIPs.
                # 0.0.0.0/0 is configured on the router/client side.
                current = parse_config(path)
                if info['peer_ip'] not in current['peer_allowed']:
                    print(f'WAIT: {iface} has no router peer {info["peer_ip"]}; leaving service and routes untouched.')
                    continue
                errors = preflight_one(path)
                if errors:
                    print(f'BLOCKED: {iface} không đạt Preflight; bỏ qua riêng router này.')
                    for e in errors:
                        print(' - ' + e)
                    continue
                unit = f'wg-quick@{iface}.service'
                if not service_enabled(unit):
                    print(f'SKIP: {unit} chưa enabled; không tự bật tunnel.')
                    continue
                state = out(['systemctl', 'show', '-p', 'ActiveState', '--value', unit])
                exists = run(['ip', 'link', 'show', 'dev', iface]).returncode == 0
                if state == 'active' and exists:
                    print(f'OK: {iface} WireGuard đang hoạt động.')
                elif state == 'active' and not exists:
                    print(f'REPAIR: {iface} unit active nhưng interface bị thiếu.')
                    if dry:
                        continue
                    p = run(['systemctl', 'restart', unit], timeout=180)
                    if p.returncode != 0:
                        print(f'ERROR restart {unit}: {(p.stdout+p.stderr)[-1200:]}')
                        continue
                elif state == 'failed':
                    print(f'REPAIR: {iface} WireGuard đang failed.')
                    if dry:
                        continue
                    run(['systemctl', 'reset-failed', unit], timeout=10)
                    p = run(['systemctl', 'start', unit], timeout=180)
                    if p.returncode != 0:
                        print(f'ERROR start {unit}: {(p.stdout+p.stderr)[-1200:]}')
                        continue
                else:
                    print(f'SKIP: {iface} đang {state or "unknown"}; không tự bật tunnel đã chủ động stop.')
                    continue
                if dry:
                    continue
                if run(['ip', 'link', 'show', 'dev', iface]).returncode != 0:
                    print(f'ERROR: interface {iface} chưa xuất hiện sau xử lý.')
                    continue
                try:
                    ensure_server_side(info)
                except Exception as exc:
                    print(f'CRITICAL: {iface} server-side route/firewall chưa thể phục hồi: {exc}')
                ui_profile = load_ui_routing_profile(info)
                if ui_profile:
                    print(
                        f'ROUTING OWNER: {iface} Docker profile "{ui_profile.get("name", ui_profile.get("networkName"))}" '
                        f'do WireGuard UI quản lý (network={ui_profile["networkName"]}, '
                        f'bridge={ui_profile["bridgeName"]}, table={ui_profile["table"]}); '
                        'bỏ qua legacy/dynamic Docker routing service.'
                    )
                    continue
                # Only tunnels without a persisted UI profile use the legacy
                # dynamic Docker routing manager. UI-owned profiles are restored
                # by the WireGuard UI app and never get a second table/service.
                if info['n'] >= 6:
                    start_or_repair_route_service(info, allow_generate=True)
                else:
                    start_or_repair_route_service(info, allow_generate=False)
            except Exception as exc:
                print(f'ERROR {iface}: {exc}')
        return 0



def fix_config_only(iface):
    if not re.fullmatch(r'wg-honey-r[1-9][0-9]{0,2}', iface):
        raise RuntimeError('Chỉ cho phép sửa wg-honey-rN; wg0/wg1 được bảo vệ')
    path = ROOT / (iface + '.conf')
    if not path.is_file():
        raise RuntimeError(f'Không tìm thấy cấu hình {path}')
    if load_ui_routing_profile(router_info(path)):
        print('FIX BLOCKED: profile Docker này do WireGuard UI quản lý; dùng UI để sửa/khôi phục routing, không ghi đè wg config.')
        return 1
    errors_before = preflight_one(path)
    print(f'=== CHECK: {iface} ===')
    if errors_before:
        for error in errors_before:
            print(' - ' + error)
    print(f'=== FIX CONFIG: {iface} ===')
    changed = normalize_new(path, force=True)
    errors_after = preflight_one(path)
    if errors_after:
        print('FIX FAILED: config vẫn không đạt Preflight.')
        for error in errors_after:
            print(' - ' + error)
        return 1
    print(f'CONFIG FIX PASS: {iface}; backup đã lưu nếu có thay đổi.')
    print('Các hook firewall WireGuard UI được giữ lại và hook Honey routing được đồng bộ.')
    return 0


def dump_settings(iface):
    if not re.fullmatch(r'wg-honey-r[1-9][0-9]{0,2}', iface):
        raise RuntimeError('Chỉ cho phép đọc wg-honey-rN; wg0/wg1 được bảo vệ')
    path = ROOT / (iface + '.conf')
    if not path.is_file():
        raise RuntimeError(f'Không tìm thấy cấu hình {path}')
    data = parse_config(path)
    v = data['values']
    print(json.dumps({
        'iface': iface,
        'path': str(path),
        'address': v.get('Address'),
        'listenPort': v.get('ListenPort'),
        'table': v.get('Table'),
        'mtu': v.get('MTU'),
        'postUp': data['hooks'].get('PostUp', []),
        'postDown': data['hooks'].get('PostDown', []),
    }, separators=(',', ':')))
    return 0


def verify_started(iface):
    if not re.fullmatch(r'wg-honey-r[1-9][0-9]{0,2}', iface):
        raise RuntimeError('Chỉ cho phép kiểm tra wg-honey-rN; wg0/wg1 được bảo vệ')
    path = ROOT / (iface + '.conf')
    unit = f'wg-quick@{iface}.service'
    failures = preflight_one(path) if path.is_file() else [f'Không tìm thấy {path}']
    active = run(['systemctl', 'is-active', '--quiet', unit], timeout=15)
    if active.returncode != 0:
        failures.append(f'{unit} chưa active.')
    link = run(['ip', 'link', 'show', 'dev', iface], timeout=15)
    if link.returncode != 0:
        failures.append(f'Interface {iface} không tồn tại.')
    wg_state = run(['wg', 'show', iface], timeout=15)
    if wg_state.returncode != 0:
        failures.append(f'wg show {iface} thất bại: {(wg_state.stderr or wg_state.stdout).strip()}')
    if failures:
        print(f'POST-CHECK FAILED: {iface}')
        for failure in failures:
            print(' - ' + failure)
        status = run(['systemctl', 'status', unit, '--no-pager', '-l'], timeout=20)
        journal = run(['journalctl', '-u', unit, '-n', '60', '--no-pager', '-o', 'short-iso'], timeout=20)
        if status.stdout or status.stderr:
            print('--- systemctl status ---')
            print((status.stdout or status.stderr)[-5000:])
        if journal.stdout or journal.stderr:
            print('--- journalctl (last 60 lines) ---')
            print((journal.stdout or journal.stderr)[-9000:])
        return 1
    current = parse_config(path)
    print(f'POST-CHECK PASS: {iface}; Preflight PASS, systemd active, interface exists, wg show OK.')
    if router_info(path)['peer_ip'] not in current['peer_allowed']:
        print('NOTE: chưa có Router peer; tunnel interface đã chạy nhưng chưa có handshake/traffic.')
    return 0


def main():
    if len(sys.argv) < 2:
        print('Usage: wg-honey-dynamic.py {guard|preflight|fix-config|settings|fix|verify|watchdog} [interface|--dry-run]')
        return 2
    command = sys.argv[1].lower()
    args = sys.argv[2:]
    try:
        configure_host_network()
    except Exception as exc:
        print(f'HOST NETWORK BLOCKED: {exc}')
        return 2
    if command == 'guard':
        if len(args) != 1:
            print('Usage: wg-honey-dynamic.py guard <interface>')
            return 2
        return guard(args[0])
    if command == 'preflight':
        if len(args) > 1:
            print('Usage: wg-honey-dynamic.py preflight [interface]')
            return 2
        return preflight(args[0] if args else None)
    if command == 'fix-config':
        if len(args) != 1:
            print('Usage: wg-honey-dynamic.py fix-config <wg-honey-rN>')
            return 2
        return fix_config_only(args[0])
    if command == 'settings':
        if len(args) != 1:
            print('Usage: wg-honey-dynamic.py settings <wg-honey-rN>')
            return 2
        return dump_settings(args[0])
    if command == 'verify':
        if len(args) != 1:
            print('Usage: wg-honey-dynamic.py verify <wg-honey-rN>')
            return 2
        return verify_started(args[0])
    if command == 'fix':
        if len(args) != 1:
            print('Usage: wg-honey-dynamic.py fix <wg-honey-rN>')
            return 2
        return fix_and_start(args[0])
    if command == 'watchdog':
        if args not in ([], ['--dry-run']):
            print('Usage: wg-honey-dynamic.py watchdog [--dry-run]')
            return 2
        return watchdog(dry=bool(args))
    print(f'Unknown command: {command}')
    return 2


if __name__ == '__main__':
    sys.exit(main())
