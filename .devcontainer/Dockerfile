# Ubuntu 24.04, the same release as CI's ubuntu-latest runners, so the app and its
# browser tests run on the same system libraries locally and in CI. The base image
# brings the `vscode` user, sudo, zsh, git, an ssh client and the locale.
FROM mcr.microsoft.com/devcontainers/base:ubuntu-24.04

# mise from its apt repository: postCreateCommand runs before DevPod applies the
# dotfiles, so the image needs its own mise for `mise install`. libatomic1 is listed
# because mise's prebuilt Node links against libatomic.so.1, which minimal Debian
# and Ubuntu images can lack.
RUN install -dm 755 /etc/apt/keyrings \
 && curl -fsSL https://mise.jdx.dev/gpg-key.pub | gpg --dearmor -o /etc/apt/keyrings/mise-archive-keyring.gpg \
 && echo "deb [signed-by=/etc/apt/keyrings/mise-archive-keyring.gpg arch=amd64] https://mise.jdx.dev/deb stable main" > /etc/apt/sources.list.d/mise.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends mise libatomic1 \
 && rm -rf /var/lib/apt/lists/*

# Mount point of the claude-config volume (compose.yaml), owned by the user so the
# empty volume takes that owner on first use.
RUN mkdir -p /home/vscode/.claude && chown vscode:vscode /home/vscode/.claude
