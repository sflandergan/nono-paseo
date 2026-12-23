# Task 7: Documentation

**Objective:** Correct a stale fixture description, a duplicated risk list, and a claim that is too broad (F2, F3, F4).

**Dependencies:** none.

**Files**

- Modify: `docs/TESTING.md`, `docs/ARCHITECTURE.md`, `README.md`

## Steps

- [ ] In `docs/TESTING.md`, replace the paragraph starting "The Docker workspace mount scenario bind-mounts a host temporary directory":

```markdown
The Docker workspace mount scenario uses a Docker volume as its workspace. The suite mounts the
volume into its container at the volume's own mountpoint path on the Docker host, because the host's
Docker daemon opens mount sources, and removes it at the end.
```

- [ ] In `docs/ARCHITECTURE.md`, replace the whole paragraph starting "The Docker daemon opens mount sources itself" and ending with the ADR 0008 link:

```markdown
The only host bind mounts an agent may use are Docker workspace mounts;
[ADR 0008](adr/0008-docker-workspace-mounts-through-volume-subpaths.md) records how they are
confined and which risks are accepted.
```

- [ ] In `README.md`, replace "Containers get no `MKNOD` capability." in the "Docker workspace mounts" section with the following, and rewrap the list item:

```markdown
Containers with a Docker workspace mount, or with volumes taken from another container, get no
`MKNOD` capability.
```

- [ ] Verify by reading `git diff`: only these three passages changed. Documentation-only changes need no other checks.
- [ ] Commit the changed files:

```text
Correct the Docker workspace mount documentation (#24)
```
