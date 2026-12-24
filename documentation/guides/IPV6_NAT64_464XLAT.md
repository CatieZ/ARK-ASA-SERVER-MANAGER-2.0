# IPv6 玩家访问指南：NAT64 / DNS64 与 464XLAT（不改服务器）

这份指南对应「方案二」：**ARK 服务器保持 IPv4，不做任何服务器端修改**，由玩家侧（或玩家所在网络）通过 NAT64/DNS64 或 464XLAT/CLAT 访问服务器。

> 适用版本：本分支 `ipv6-nat64-client`。主分支的「IPv6 Relay」是另一种方案（服务器侧中继，玩家无需客户端支持）；两者不要同时依赖。

## 原理

```
方式 A：NAT64 + DNS64
玩家(IPv6-only) ── IPv6 ──▶ DNS64（把域名合成 64:ff9b::/96 的 AAAA）
                     └── IPv6 ──▶ NAT64 网关 ── IPv4 ──▶ ARK 服务器（IPv4）

方式 B：464XLAT / CLAT
玩家 App 使用 IPv4 套接字 ──▶ 本机 CLAT（192.0.0.0/29 或专用本地 IPv4）
                         └── IPv6 ──▶ NAT64 网关 ── IPv4 ──▶ ARK 服务器（IPv4）
```

- **NAT64/DNS64**：玩家不需要本地 IPv4 栈；但必须用**域名**连接（DNS64 只对域名合成 AAAA），直接输入 IPv4 字面量不会触发。
- **464XLAT/CLAT**：玩家设备上有 CLAT 提供本地 IPv4，App 直接连接 IPv4 地址即可，对 ARK 来说是普通 IPv4 连接。

## 服务器侧要求（保持不变）

1. 服务器有玩家可达的**公网 IPv4**（或通过 `playit.gg` 等 UDP 隧道暴露一个 IPv4:端口）。
2. 端口按游戏版本放行（与正常 IPv4 开服一致）：
   - ASA：`7777/UDP`（游戏）；`27015/UDP`（查询，可选）；`27020/TCP`（RCON，若启用）。
   - ASE：`7777/UDP`、`7778/UDP`、`27015/UDP`；`27020/TCP`（RCON，若启用）。
3. 服务器不需要 IPv6 地址，不需要改 `-MultiHome`，不需要中继。

在管理器里打开服务器详情 →「IPv6 / NAT64」按钮，可以：
- 查看/复制玩家的 IPv4 连接地址（`公网IPv4:游戏端口`）；
- 填写并保存一个**玩家连接域名**（DDNS，指向服务器公网 IPv4），供 NAT64/DNS64 玩家使用；该域名保存在 `settings` 表的 `ipv6_client_hostname_<asa|ase>_<id>`。

## 玩家侧怎么连

### A. 玩家网络自带 NAT64 + DNS64（常见于 IPv6-only 的移动网络/部分宽带）

1. 先确认玩家网络有可用的 DNS64：在玩家设备上执行 `nslookup 你的域名`，若返回 `64:ff9b::...` 形式的 AAAA 记录，说明 DNS64 生效。
2. 在 ARK 中通过**域名**连接：
   - 游戏控制台：`open ark.example.com:7777`（端口按服务器配置替换）。
   - EOS/Steam 的服务器浏览器列表可能仍按 ARK 上报的 IPv4 信息工作；如果列表里进不去，用控制台直连域名。
3. 如果域名解析不出 `64:ff9b::` 地址，说明玩家侧没有可用的 DNS64/NAT64，无法用方式 A。

### B. 玩家设备有 464XLAT / CLAT

- **Android / iOS**：在 IPv6-only 蜂窝网络中通常由运营商提供 464XLAT，App 直接使用 IPv4 地址即可；在只有 IPv6 的 Wi-Fi 下则取决于该 Wi-Fi 是否提供 NAT64/DNS64 或 CLAT。
- **Linux**：可使用 `clatd`（配合 NAT64 网关）或 `tayga` 的 CLAT 模式；设置好后本机会出现一个本地 IPv4 地址，直接填服务器 IPv4 地址连接。
- **Windows 10/11**：系统没有内置 CLAT。需要以下之一：
  - 双栈网络（有 IPv4 通路，最常见、最省事）；
  - 在旁路/虚拟机上跑一个 Linux CLAT 网关（包括 WSL2 内的 Linux），把 Windows 的默认 IPv4 路由指向它；
  - 路由器/CPE 本身提供 464XLAT。
- 使用 CLAT 时，服务器端完全无感，玩家在 ARK 里正常填 `IPv4:7777` 即可。

## ARK 客户端本身能“支持 IPv6”吗？

- ARK 客户端（ASA / ASE）没有公开的 IPv6 开关，网络层由闭源客户端 + Steam/EOS SDK 决定。**无法通过启动参数、INI 或 Mod 让客户端原生使用 IPv6**；修改客户端二进制也不可行（违反 EULA/反作弊，且没有源码）。
- 如果你想知道当前客户端版本是否能连 IPv6 目标地址，可以做一个简单测试：服务器先有一个 IPv6 可达入口（例如主分支的 IPv6 Relay，或你自己在 IPv4 服务器前做的 IPv6→IPv4 转发），然后在游戏控制台执行：
  - `open [2001:db8::1]:7777`（如果服务器端口不是 7777 就替换端口）
  - 能进入服务器 → 客户端支持 IPv6 目标地址，主分支的方案就够用；
  - 提示地址无效/连接失败 → 客户端网络栈只走 IPv4，需要让客户端网络提供 CLAT。
- **注意**：只开 NAT64 + DNS64 不等于 ARK 客户端支持 IPv6。NAT64/DNS64 主要服务“会按域名自己发起 IPv6 连接”的应用；ARK 客户端内部按 IPv4 套接字/IPv4 地址工作，最可靠的方式是给客户端提供 **464XLAT / CLAT** 的本地 IPv4。
- 一旦客户端拿到 CLAT 提供的本地 IPv4，ARK 的服务器列表、EOS/Steam 匹配、控制台直连都会像正常 IPv4 网络一样工作；服务器保持 IPv4，不需要任何修改。

### 示例：给局域网提供 464XLAT（Linux / OpenWrt 路由器）

适用场景：路由器的 WAN 是 IPv6-only，但能使用运营商的 NAT64 + DNS64；局域网内的 Windows/主机需要“本地 IPv4”来运行 ARK。

1. 路由器开启 IPv6 转发：`sysctl -w net.ipv6.conf.all.forwarding=1`。
2. 在路由器上安装并运行 CLAT（OpenWrt 的 `464xlat` 包 / 发行版对应的 `clatd`），在 WAN 接口上启动；系统会创建一个 CLAT 接口并得到一个本地 IPv4 地址（常见为 `192.0.0.2`），同时建立默认 IPv4 路由。
3. 给 LAN 分配私有 IPv4 网段（例如 `192.168.50.0/24`），并通过 CLAT 做 SNAT（接口名以实际为准）：
   ```bash
   # 路由器上给 LAN 的 IPv4 提供 NAT 出口（把 clat0 换成实际 CLAT 接口名）
   iptables -t nat -A POSTROUTING -s 192.168.50.0/24 -o clat0 -j MASQUERADE
   ```
4. LAN 客户端通过 DHCP 拿到 `192.168.50.x` 地址和默认网关；DNS 指向 DNS64（或由路由器转发到 DNS64）。
5. 验证：在 Windows/主机上 `curl -4 ifconfig.me`（或浏览器打开 IPv4 网站）能成功；然后 ARK 里正常填服务器的 IPv4 地址即可。
6. Windows 10/11 的以太网/Wi-Fi 没有内置 CLAT，所以需要上面的路由器/CPE，或者一台 Linux/WSL 网关；手机热点/4G/5G CPE 通常已经自带 464XLAT。

## 自建 NAT64 / DNS64 网关（局域网或 IPv6-only 网络）

如果玩家侧没有运营商提供的 NAT64/DNS64，可以在局域网里用一台 **Linux 双栈网关**（有公网 IPv4 + 可路由的 IPv6 前缀）提供：

- NAT64：Jool（内核模块）或 Tayga（用户态 + TUN）；
- DNS64：Unbound（或 BIND）把 A 记录合成为 `64:ff9b::/96` 的 AAAA；
- 客户端 DNS 指向该网关（并通过 RA/RDNSS 或 DHCP 下发）。

### 示例：Jool + Unbound

```bash
# 网关：开启 IPv6 转发
sudo sysctl -w net.ipv6.conf.all.forwarding=1

# Jool NAT64（默认使用 64:ff9b::/96 前缀；具体版本子命令以 jool --help 为准）
sudo modprobe jool
sudo jool instance add --netfilter --pool6 64:ff9b::/96
```

Unbound `dns64` 配置示例（`/etc/unbound/unbound.conf.d/dns64.conf`）：

```yaml
server:
  interface: 0.0.0.0
  access-control: 192.168.1.0/24 allow
  module-config: "dns64 validator iterator"
  dns64-prefix: 64:ff9b::/96
  do-ip6: yes
```

> 注意：NAT64 网关自己必须有可用的 IPv4 出口（对公网 IPv4 做 SNAT/MASQUERADE，或网关本身有公网 IPv4）；客户端与网关之间要有 IPv6 路由；客户端 DNS 必须指向该 DNS64。按实际网卡/网段调整防火墙与路由。

### 示例：Tayga（用户态 NAT64）

`/etc/tayga.conf` 示意（地址按实际修改）：

```ini
tun-device nat64
ipv4-addr 192.168.255.1
ipv6-addr 2001:db8:1::1
prefix 64:ff9b::/96
dynamic-pool 192.168.255.0/24
data-dir /var/lib/tayga
```

```bash
sudo sysctl -w net.ipv4.ip_forward=1
sudo sysctl -w net.ipv6.conf.all.forwarding=1
sudo tayga --config /etc/tayga.conf
sudo ip link set nat64 up
sudo ip -4 addr add 192.168.255.1/24 dev nat64
sudo ip -6 addr add 2001:db8:1::1/64 dev nat64
sudo ip -6 route add 64:ff9b::/96 dev nat64
# 另需为 192.168.255.0/24 配置到公网 IPv4 的 SNAT/MASQUERADE
```

DNS64 部分同样可以用 Unbound（见上）。

### 示例：Linux 客户端 CLAT

`clatd` 属于 464XLAT 的 CLAT 部分，通常需要运营商/网关的 NAT64 前缀与 MTU 信息；也可以使用 `tayga` 配置一个本地 CLAT 实例。这里不展开具体发行版安装方式，核心是：**给 IPv6-only 客户端提供一个本地 IPv4 地址与默认 IPv4 路由，底层通过 NAT64 前缀出去**。

## 验证与排查

| 检查 | 方法 |
|---|---|
| 服务器 IPv4 可达 | 管理器状态栏 WAN 显示正常；外部用 `telnet 公网IPv4 27020`（TCP RCON）或 A2S 查询 |
| DNS64 是否生效 | 玩家侧 `nslookup 你的域名` → 出现 `64:ff9b::...` 的 AAAA |
| NAT64 基本连通 | `curl -6 http://[64:ff9b::<IPv4十六进制>]` 或 `ping -6` 到合成地址 |
| CLAT 是否工作 | 玩家侧 `curl -4 ifconfig.me` / `ipconfig` 出现本地 IPv4（如 `192.0.0.2`） |
| ARK 进服 | 控制台 `open 域名:7777`（NAT64）或 `open IPv4:7777`（CLAT） |

## 常见问题

- **NAT64 玩家用 IP 直连失败**：DNS64 只合成域名，请改用域名连接。
- **EOS/Steam 列表进不去**：列表/匹配可能只走 IPv4；优先用控制台直连（域名或 CLAT 下的 IPv4）。
- **能 ping 通但 ARK 连不上**：确认 UDP 端口（7777/7778/27015）放行；NAT64 通常只做无状态地址转换，但网关防火墙仍需放行这些 UDP 端口。
- **间歇断线**：NAT64 增加 20 字节 IPv6 头，检查 MTU/MSS clamp（玩家侧可尝试 1400–1450 MTU）。
- **运营商 CGNAT**：若服务器侧没有公网 IPv4，NAT64 也帮不上忙；需要公网 IPv4、IPv4 隧道（playit.gg 等），或主分支的 IPv6 Relay + 服务器可达的 IPv6。

## 参考

- RFC 6146（NAT64）、RFC 6147（DNS64）、RFC 6877（464XLAT）、RFC 6052（IPv4-embedded IPv6 地址格式）
- Jool 文档：<https://www.jool.mx/>
- Tayga：<https://github.com/apalrd/tayga>
- Unbound DNS64：<https://unbound.docs.nlnetlabs.nl/>
