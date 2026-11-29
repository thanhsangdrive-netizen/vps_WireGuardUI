# Changelog

WireGuard UI follows [semantic versioning](https://semver.org): the major number changes when an
update needs your attention (a new interface, changed behaviour), the minor number for new features,
the patch number for fixes. Settings → About shows the version and the build (the git commit it was
made from), so two installs of the same version can still be told apart.

## 2.1.0 (2026-11-29)

### Changed
- Green is back for good states: online and connected dots, running networks, success messages,
  the "On" and "Up to date" badges, allow rules, finished setup steps and a working internet exit.
  Blue and purple stay out.
- The password strength bar turns green only for good and strong passwords.
- README: a new introduction (why use it, what people use it for, all features at a glance) and
  install steps for the public repository.

### Added
- A LICENSE file (MIT).

## 2.0.0 (2026-11-29)

### Changed
- New web interface built with React and shadcn/ui: collapsible sidebar, command palette (Ctrl K),
  bottom navigation on phones, split-screen sign-in page.
- WireGuard red is the brand colour. Blue, green and purple are no longer used anywhere.
- Group colours are now red, amber, pink, grey and black. Existing groups are moved to the closest
  one on the first start (blue to black, aqua and green to grey, purple and magenta to pink, yellow
  and orange to amber).
- Group cards and network map nodes show the group colour on their icon instead of a coloured edge.

### Added
- Dashboard and analytics with a time range picker, bulk actions in the client list, client forms in
  a side panel, a zoomable network map.
- The version and build (git commit and date) in Settings → About, Settings → Updates, the metrics
  and the server log. The installer says which version it updated from and to.

## 1.0.0 (2026-11-28)

First release.

- One-command installer for Ubuntu, Debian, Rocky/Alma/RHEL, Fedora, Arch and openSUSE, with
  automatic HTTPS (Caddy) and updates by re-running it.
- Clients with QR codes, config files, one-line setup commands for Windows, macOS and Linux, and
  share links.
- Groups, multiple networks, site-to-site, internet exit through another server, per-client access
  rules.
- Traffic history, sessions, monitoring (sites, connections, timeline) and blocking.
- Two-factor sign-in, single sign-on, audit log, backups, Prometheus and JSON metrics.
- English and Vietnamese.
