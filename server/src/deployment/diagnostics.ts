export interface DeploymentDiagnosis {
  summary:string;
  category:'dependency'|'build'|'port'|'memory'|'permissions'|'network'|'unknown';
  likelyCause:string;
  recommendedActions:string[];
  confidence:'high'|'medium'|'low';
}
const rules:Array<{category:DeploymentDiagnosis['category'];pattern:RegExp;summary:string;cause:string;actions:string[]}>=[
  {category:'dependency',pattern:/npm ERR!.*(ERESOLVE|peer dep|could not resolve)|unable to resolve dependency tree/i,summary:'Dependency resolution failed',cause:'The package manager could not produce a compatible dependency tree.',actions:['Inspect the conflicting package versions in package.json.','Align peer dependency versions, then retry the deployment.','Avoid using --force until the dependency conflict is understood.']},
  {category:'dependency',pattern:/npm ERR!.*(ETARGET|notarget|404 Not Found)|No matching version found/i,summary:'A dependency version is unavailable',cause:'A package or requested version could not be found in the configured registry.',actions:['Check the package name and pinned version.','Verify the registry URL and network access from the VM.']},
  {category:'memory',pattern:/JavaScript heap out of memory|heap out of memory|ENOMEM|Cannot allocate memory|killed process/i,summary:'The build likely ran out of memory',cause:'The operating system or Node.js process exhausted available memory.',actions:['Check free memory and swap on the target VM.','Build with a larger-memory instance or add temporary swap.','Reduce parallel build workers and avoid retaining large artifacts.']},
  {category:'port',pattern:/EADDRINUSE|address already in use/i,summary:'The application port is already occupied',cause:'Another process is listening on the configured application port.',actions:['Inspect the process bound to the configured port.','Stop the stale process or choose a different application port.']},
  {category:'permissions',pattern:/EACCES|permission denied|operation not permitted/i,summary:'The deployment user lacks permission',cause:'The SSH deployment user cannot read, write or execute a required path or command.',actions:['Check ownership and permissions of the deployment directory.','Run the deployment with a dedicated non-root user that owns its app directory.','Check execute permissions on scripts and binaries.']},
  {category:'network',pattern:/ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|network is unreachable/i,summary:'A network connection failed',cause:'The target could not reach a dependency or the application endpoint.',actions:['Check DNS and outbound firewall rules on the VM.','Verify the dependency hostname and port.','Confirm inbound rules expose only the intended application and SSH ports.']},
  {category:'build',pattern:/SyntaxError|TS[0-9]{4}:|Module not found|Cannot find module|Failed to compile/i,summary:'The source code failed to compile',cause:'The compiler or bundler found a source, import or type error.',actions:['Open the first compiler error rather than fixing later cascading errors.','Verify import paths, file-name casing and installed dependencies.','Run the project build command locally with the same Node.js version.']}
];
export function diagnoseDeploymentFailure(logs:string):DeploymentDiagnosis {
  const excerpt=logs.slice(-30_000);
  for(const rule of rules)if(rule.pattern.test(excerpt))return {summary:rule.summary,category:rule.category,likelyCause:rule.cause,recommendedActions:rule.actions,confidence:'high'};
  return {summary:'No known failure signature detected',category:'unknown',likelyCause:'The available deployment output does not match a recognised failure pattern.',recommendedActions:['Inspect the complete build and runtime logs around the first error.','Check the target VM health, Node.js version, disk space and network access.','Retry once after confirming the source and infrastructure are unchanged.'],confidence:'low'};
}
