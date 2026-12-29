# Security

CoreLeaf is an alpha: do not run it in production. Security reports are still welcome, and handled privately.

## Reporting a vulnerability

Report it through GitHub's private vulnerability reporting: the repository's **Security** tab, then **Report a vulnerability**. Do not open a public issue, a discussion or a pull request about it.

Say what is affected (the version, the package, the setup) and how to reproduce it. You will get an answer within a week. Once a fix is released, the advisory is published, with credit to you if you want it.

## What is not a vulnerability

- **What a plugin can do.** A plugin runs in the server's process with Node's full access: its declared permissions limit what the CMS gives it, not what its code can do. Installing a plugin means trusting it.
- What needs an administrator's account, or access to the server, its files or its environment.

## Supported versions

Only the latest alpha gets fixes.
