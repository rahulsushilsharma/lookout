Project memory and tasks: see `.lookout/`, run `lookout brief`.

## Builds

Always build in the cloud with the CI pipeline (GitHub Actions), then download the release. Do not build on this machine: its disk is small and build output fills it.

- Released build: `gh release download <tag>`. Pushing a `v*` tag starts the release pipeline.
- No pipeline in this project yet? Set one up before building.
