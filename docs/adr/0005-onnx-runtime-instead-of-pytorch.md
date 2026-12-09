# 0005. ONNX Runtime instead of PyTorch for MiniLM

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

v2 embeds text with all-MiniLM-L6-v2, both in the API (for each question) and in the ingest job (for each chunk) ([architecture §6](../architecture.md#6-models)). The API runs on a Cloud Run instance with 512 MB of memory, and its image must fit Artifact Registry's free storage ([§7](../architecture.md#7-hosting-and-deploy)). The default sentence-transformers install brings PyTorch, a full training framework with GPU libraries, while we only need to run the model on a CPU.

## Decision

We export MiniLM once from sentence-transformers to ONNX and run it with ONNX Runtime, in the API and in the ingest job. The Docker image contains no PyTorch.

## Alternatives considered

- **PyTorch, default install.** The library's standard path and the least code, but it brings GPU libraries we never use, into an image and an instance with tight size limits.
- **PyTorch, CPU-only.** Smaller than the default install, but still a full training framework for a job that only runs the model.

## Consequences

- We expect a smaller image, lower memory use and a faster start than with PyTorch. No numbers are quoted yet: the v2 Docker image ticket measures image size, memory use and startup on the real image and adds them to this record.
- The ingest and the API load the same `.onnx` file, so the stored vectors and the question vectors match ([§6](../architecture.md#6-models)). A new export means re-embedding every chunk in `embedding_v2`.
- Without sentence-transformers at run time, our code does the work it did around the model: tokenizing the text and pooling the model's output into one vector.
