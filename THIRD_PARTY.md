# Third-party assets

- The local font comes from **Inter**, under the [SIL Open Font License](https://github.com/rsms/inter/blob/master/LICENSE.txt).
- The dashboard icons come from [Lucide](https://lucide.dev/license).
- The upstream brand mark is distributed via [Simple Icons](https://simpleicons.org/). The OpenAI name and mark identify the respective integration.
- Docker and the setup script fetch the quantized [Xenova ONNX conversion](https://huggingface.co/Xenova/all-MiniLM-L6-v2) of [all-MiniLM-L6-v2](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2), Apache-2.0 licensed. The runtime checks local files against SHA-256 values listed in the download script during provisioning.
- Dependency names and versions are pinned by package-lock.json. See the installed packages for their licenses.
