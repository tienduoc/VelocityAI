import "server-only";

import { getGithubApp } from "@/lib/github/app";

/**
 * Downloads a repository snapshot (.tar.gz) at `ref` with the installation
 * token. Used by the agent's sandbox check, so the token itself never leaves
 * the app.
 */
export async function downloadRepoTarball(input: {
  installationId: number;
  fullName: string;
  ref: string;
  maxBytes: number;
}): Promise<ArrayBuffer> {
  const [owner, repo] = input.fullName.split("/");
  if (!owner || !repo) throw new Error(`Invalid repository name: ${input.fullName}`);
  const octokit = await getGithubApp().getInstallationOctokit(input.installationId);
  const res = await octokit.request("GET /repos/{owner}/{repo}/tarball/{ref}", {
    owner,
    repo,
    ref: input.ref,
  });
  const data = res.data as ArrayBuffer;
  if (data.byteLength > input.maxBytes) {
    throw new Error(
      `The repository snapshot is ${Math.round(data.byteLength / 1048576)} MB, over the ${Math.round(input.maxBytes / 1048576)} MB limit.`,
    );
  }
  return data;
}
