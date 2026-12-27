#!/usr/bin/env python3
"""Local helpers for suAsher/blog. No push, SSH deployment, or production QA."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess
import sys
import tarfile
import tempfile


def require(condition, message):
    if not condition:
        raise ValueError(message)


def checkout(directory):
    here = Path(directory or ".").resolve()
    roots = [here, *here.parents] if not directory else [here]
    if not directory:
        roots.append(here / "repo")
    for root in roots:
        if all((root / name).exists() for name in
               (".git", "package.json", "auth/go.mod", "scripts/local-private-server.mjs")):
            if json.loads((root / "package.json").read_text())["name"] == "asher-knowledge-space":
                return root
    raise ValueError("请进入 suAsher/blog 代码目录，或传入 --repo /path/to/repo。")


def run(root, *args, env=None, capture=False):
    command = list(map(str, args))
    if not capture:
        print("+", shlex.join(command), flush=True)
    result = subprocess.run(command, cwd=root, env=env, check=True,
                            stdout=subprocess.PIPE if capture else None, text=True)
    if capture:
        return result.stdout.rstrip("\n")


def git(root, *args):
    return run(root, "git", *args, env=dict(os.environ, GIT_OPTIONAL_LOCKS="0"), capture=True)


def state(root):
    return git(root, "status", "--porcelain=v1", "--untracked-files=all", "--ignore-submodules=none")


def versions(root):
    pkg = json.loads((root / "package.json").read_text())
    lock = json.loads((root / "package-lock.json").read_text())
    v = pkg["version"]
    require(v == lock["version"] == lock["packages"][""]["version"], "package 与 lock 的版本不一致。")
    require(re.fullmatch(r"\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?", v), "请复核项目版本格式。")
    return v


def status(root, remote):
    head = git(root, "rev-parse", "HEAD")
    changes = state(root)
    branch = git(root, "branch", "--show-current")
    print("目录", root, "\n当前分支", branch or "(detached)", "\nHEAD", head,
          "\n工作区", "有变更或未跟踪文件" if changes else "干净")
    tag = "refs/tags/v" + versions(root)
    print("清单版本", tag[10:])
    local = {}
    for line in git(root, "for-each-ref", "--format=%(objectname) %(refname)", "refs/heads", "refs/tags").splitlines():
        oid, ref = line.split()
        local[ref] = oid
    if tag in local:
        print("本地标签目标", git(root, "rev-parse", tag + "^{}"))
    else:
        print("未发现本地同名版本标签。")
    if not remote:
        print("仅核查本机，未访问 GitHub。核对远端请使用 status --remote。")
        return 0
    url = git(root, "remote", "get-url", "origin")
    require(re.fullmatch(r"(?:git@github\.com:|ssh://git@github\.com/|https://github\.com/)suAsher/blog(?:\.git)?/?",
                         url, re.I), "origin 与预期仓库不符，未访问远端。请核对真实来源。")
    refs = {}
    for line in git(root, "ls-remote", "--symref", "origin", "HEAD", "refs/heads/*", "refs/tags/*").splitlines():
        oid, ref = line.split("\t", 1)
        if oid.startswith("ref: "):
            print("GitHub 默认分支", oid[5:])
        else:
            refs[ref] = oid
    main = "refs/heads/main"
    require(main in refs, "未找到 GitHub main。")
    for ref in sorted(set(local) | {r for r in refs if r != "HEAD" and not r.endswith("^{}")}):
        if ref not in local:
            print("仅 GitHub 有这个分支或标签", ref)
        elif ref not in refs:
            print("仅本地有这个分支或标签", ref)
        elif local[ref] != refs[ref]:
            print("同名引用不同", ref, local[ref], refs[ref])
    target = refs.get(tag + "^{}", refs.get(tag))
    print("GitHub main", refs[main], "\nGitHub", tag, "目标", target or "不存在")
    same = local.get(main) == refs[main]
    print("本地 main 与远端 main", "相同" if same else "不同")
    print("当前 HEAD 与远端 main", "相同" if head == refs[main] else "不同")
    if tag in refs:
        print("远端版本标签与当前 HEAD", "相同" if target == head else "不同")
    # Feature branches, historical tags and new untagged commits are reported separately.
    return 0 if same and head == refs[main] and not changes else 1


def local_env(examples="1"):
    env = {k: v for k, v in os.environ.items()
           if not k.startswith(("BLOG_TEST_", "AI_", "ASHER_", "AUTH_", "PUBLIC_SITE"))
           and k not in ("LOCAL_VISUAL_QA", "CONTENT_TIMEZONE", "GOARCH", "GOOS",
                         "CGO_ENABLED", "GOFLAGS", "NODE_ENV", "PLAYWRIGHT_BASE_URL")}
    env.update(BLOG_TEST_LOCAL_AUTH="1", BLOG_INCLUDE_EXAMPLES=examples,
               ASTRO_TELEMETRY_DISABLED="1", GOWORK="off")
    return env


def check(root, args):
    env = local_env()
    require(1024 <= args.port <= 65535, "端口需在 1024 到 65535 之间。")
    env["BLOG_TEST_LOCAL_PORT"] = str(args.port)
    jobs = []
    if args.suite in ("quick", "full"):
        jobs.extend([
            (root, ["npm", "run", "check"]),
            (root, ["npm", "run", "test:coverage" if args.suite == "full" else "test"]),
            (root, ["python3", "-B", "-m", "unittest", "discover", "-s", "tests", "-p", "test_*.py"]),
            (root, ["node", "--test", "tools/clipper/tests/clip.test.mjs"]),
            (root / "auth", ["go", "vet", "./..."]),
            (root / "auth", ["go", "test"] + (["-race", "-cover"] if args.suite == "full" else []) + ["./..."]),
        ])
    jobs.append((root, ["npm", "run", "build"]))
    if args.suite in ("smoke", "full"):
        jobs.append((root, ["node", "tests/sync-markdown-live.mjs"]))
        opts = ["--project=desktop", "workbench.spec.ts", "outline.spec.ts",
                "resource-search.spec.ts", "experiment-archive.spec.ts"] if args.suite == "smoke" else []
        jobs.append((root, ["npm", "run", "test:e2e", "--"] + opts))
    if args.suite == "full":
        jobs.append((root, ["npm", "run", "test:examples"]))
    print("本机测试计划", args.suite, "默认示例开启", flush=True)
    if args.suite != "quick":
        print("临时同步服务使用随机端口，Playwright 使用", args.port, flush=True)
    if args.suite == "full":
        print("关闭示例回归单独使用 4443，并在结束时重建默认站点。", flush=True)
    if args.plan:
        for cwd, cmd in jobs:
            line = shlex.join(cmd)
            if "test:e2e" in cmd:
                line += " --output=<本次临时目录>"
            print(cwd.relative_to(root), line)
        return
    require((root / "node_modules/.bin/astro").exists(), "请先在代码目录执行 npm ci。")
    with tempfile.TemporaryDirectory(prefix="asher-tests-") as output:
        for cwd, cmd in jobs:
            if "test:e2e" in cmd:
                cmd += ["--output=" + output]
            run(cwd, *cmd, env=env)
    print("已完成本机测试", args.suite, "，不含线上验证。")


def sha256(file):
    digest = hashlib.sha256()
    with file.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def pack(root, args):
    """Build from committed inputs, avoiding ignored .env and unreviewed local assets."""
    require(not state(root), "工作区含未提交或未跟踪文件，未打包。")
    version = versions(root)
    revision = git(root, "rev-parse", "HEAD")
    output = Path(args.output).resolve()
    require(root != output and root not in output.parents, "发布目录必须位于仓库之外。")
    require(not output.exists(), "指定一个全新的输出目录，避免混用旧包。")
    require((root / "node_modules/.bin/astro").exists(), "请先在代码目录执行 npm ci。")
    env = local_env(args.examples)
    with tempfile.TemporaryDirectory(prefix="asher-build-") as scratch:
        folder = Path(scratch)
        require(root not in folder.parents, "请将 TMPDIR 设为仓库外的临时目录。")
        site = folder / "site"
        site.mkdir()
        source = folder / "source.tar"
        run(root, "git", "archive", "--format=tar", "--output=" + str(source),
            revision, "--", ".", ":(exclude)docs/qa/**")
        with tarfile.open(source) as tar:
            for item in tar:
                path = Path(item.name)
                require(not path.is_absolute() and ".." not in path.parts and (item.isdir() or item.isfile()),
                        "源码归档含特殊路径或链接，请人工审查。")
                require(path.parts[0] not in {"data", "dist", "secrets", "gateway", ".git", "node_modules"}
                        and path.name not in {"runtime.env", "access.json", "session.json", ".env"}
                        and not path.name.endswith((".pem", ".key")), "归档含本地配置、私有资料或生成目录，未打包。")
        run(folder, "tar", "-xf", source, "-C", site)
        (site / "node_modules").symlink_to(root / "node_modules", target_is_directory=True)
        run(site, "npm", "run", "build", env=env)
        dist = site / "dist"
        for entry in ("index.html", "login/index.html", "manage/index.html", "lab/index.html", "sw.js"):
            require((dist / entry).is_file() and (dist / entry).stat().st_size, "缺少构建产物 " + entry)
        require(not any(p.is_symlink() for p in dist.rglob("*")), "dist 内有符号链接，请审查。")
        # The service embeds the public reading tools that this same build produced.
        tools = root / "auth/public/reader"
        built = site / "auth/public/reader"
        require((built / "manifest.json").is_file(), "缺少公开页阅读组件，请检查 npm run build。")
        for old in tools.iterdir():
            if old.name != ".gitkeep":
                old.unlink()
        for new in built.iterdir():
            shutil.copy2(new, tools / new.name)
        exe = folder / "auth-service"
        env.update(CGO_ENABLED="0", GOOS="linux", GOARCH=args.arch)
        run(root / "auth", "go", "build", "-buildvcs=true", "-trimpath", "-ldflags=-s -w",
            "-o", exe, ".", env=env)
        info = run(root, "go", "version", "-m", exe, capture=True)
        for field in ("vcs.revision=" + revision, "vcs.modified=false", "GOOS=linux", "GOARCH=" + args.arch):
            require(field in info, "Go 二进制来源或平台无法核对。")
        require(not state(root) and git(root, "rev-parse", "HEAD") == revision, "打包过程工作树或提交变更。")
        (folder / "revision").write_text(revision + "\n")
        with tarfile.open(source, "r") as original, tarfile.open(folder / "site.tar.gz", "w:gz", compresslevel=1) as archive:
            for item in original:
                archive.addfile(item, original.extractfile(item) if item.isfile() else None)
            archive.add(dist, arcname="dist")
        names = ("site.tar.gz", "auth-service", "revision")
        (folder / "SHA256SUMS").write_text("".join(sha256(folder / name) + "  " + name + "\n" for name in names))
        output.mkdir(mode=0o700)
        for name in (*names, "SHA256SUMS"):
            shutil.copy2(folder / name, output / name)
            require(sha256(output / name) == sha256(folder / name), "输出校验失败，请弃用此包。")
    print("本机发布包", output, "v" + version, revision, "linux/" + args.arch, "示例=" + args.examples)
    print("未打标签、推送或部署。")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", help="代码仓库根目录，默认从当前目录定位")
    sub = parser.add_subparsers(dest="action", required=True)
    status_args = sub.add_parser("status", help="只读核对 Git")
    status_args.add_argument("--remote", action="store_true", help="向 GitHub 查询实时引用")
    tests = sub.add_parser("check", help="运行本机验证")
    tests.add_argument("suite", choices=["quick", "smoke", "full"])
    tests.add_argument("--port", type=int, default=4780)
    tests.add_argument("--plan", action="store_true", help="只打印步骤")
    package = sub.add_parser("pack", help="只在本地构建 Linux 发布包")
    package.add_argument("--arch", choices=["amd64", "arm64"], required=True)
    package.add_argument("--examples", choices=["0", "1"], required=True)
    package.add_argument("--output", required=True)
    args = parser.parse_args()
    root = checkout(args.repo)
    if args.action == "status":
        return status(root, args.remote)
    if args.action == "check":
        check(root, args)
    else:
        pack(root, args)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, subprocess.CalledProcessError, KeyError, ValueError, tarfile.TarError) as error:
        print("操作中止，未完成验证。", error, file=sys.stderr)
        sys.exit(2)
