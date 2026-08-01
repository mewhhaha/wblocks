# Security policy

## Supported versions

Security fixes are made on the `main` branch. This repository is a set of
source building blocks rather than a hosted authentication service, so
consumers are responsible for tracking changes and redeploying their copies.

## Report a vulnerability

Do not open a public issue for a suspected vulnerability. Use
[GitHub private vulnerability reporting](https://github.com/mewhhaha/wblocks/security/advisories/new)
and include:

- the affected Worker, route, or RPC method;
- the expected and observed behavior;
- reproduction steps or a minimal proof of concept;
- the likely impact and any known mitigations.

You should receive an acknowledgement within three business days. Please
allow time for validation and a coordinated fix before public disclosure.

## Deployment responsibility

Before deploying, replace every placeholder Cloudflare resource identifier,
restrict service bindings to the documented callers, configure a verified
email sender, and exercise the production-origin integration. Application
authorization and deletion of application-owned records remain the
consumer's responsibility.
