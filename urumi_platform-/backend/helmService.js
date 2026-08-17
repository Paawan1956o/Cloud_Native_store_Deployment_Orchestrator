const { exec } = require('child_process');
const path = require('path');

// Absolute path to your WooCommerce Helm chart
// backend/../charts/woocommerce
const CHART_PATH = path.resolve(__dirname, '../charts/woocommerce');

/**
 * Run a shell command safely
 */
const runCommand = (command) => {
  return new Promise((resolve, reject) => {
    console.log('📋 Command:', command);
    exec(
      command,
      {
        shell: '/bin/bash',     // important for WSL / Linux
        timeout: 300000         // 5 minutes (Helm installs can be slow)
      },
      (error, stdout, stderr) => {
        if (error) {
          console.error('❌ Command failed:', command);
          console.error('❌ Error:', error.message);
          console.error('❌ Stderr:', stderr);
          reject(stderr || error.message);
        } else {
          console.log('✅ Command succeeded');
          console.log('📤 Output:', stdout);
          resolve(stdout);
        }
      }
    );
  });
};

/**
 * Create a new WooCommerce store
 */
const createStore = async (storeId) => {
  const namespace = `store-${storeId}`;
  const releaseName = `store-${storeId}`;
  const domain = `${releaseName}.127.0.0.1.nip.io`;

  console.log('🏗️  Creating store:', storeId);
  console.log('📦 Namespace:', namespace);
  console.log('🌐 Domain:', domain);

  // Use values-local.yaml for local development
  const valuesFile = process.env.NODE_ENV === 'production' 
    ? path.resolve(__dirname, '../charts/woocommerce/values-prod.yaml')
    : path.resolve(__dirname, '../charts/woocommerce/values-local.yaml');

  console.log('📄 Using values file:', valuesFile);

  // Build command safely (NO multiline shell tricks)
  const cmd = [
    'helm install',
    releaseName,
    CHART_PATH,
    '--namespace', namespace,
    '--create-namespace',
    '-f', valuesFile,
    `--set ingress.hosts[0].host=${domain}`,
    `--set ingress.hosts[0].paths[0].path=/`,
    `--set ingress.hosts[0].paths[0].pathType=Prefix`
  ].join(' ');

  console.log('🚀 Executing Helm install...');
  return runCommand(cmd);
};

/**
 * Delete a WooCommerce store
 */
const deleteStore = async (storeId) => {
  const namespace = `store-${storeId}`;
  const releaseName = `store-${storeId}`;

  console.log('🗑️  Deleting store:', storeId);
  console.log('📦 Namespace:', namespace);

  // Try Helm uninstall first (ignore errors if not found)
  const helmCmd = `helm uninstall ${releaseName} -n ${namespace} || true`;
  
  // Then delete namespace (this will clean up everything)
  const nsCmd = `kubectl delete namespace ${namespace} --ignore-not-found=true`;

  const cmd = `${helmCmd} && ${nsCmd}`;

  console.log('🚀 Executing cleanup...');
  return runCommand(cmd);
};

module.exports = {
  createStore,
  deleteStore
};
