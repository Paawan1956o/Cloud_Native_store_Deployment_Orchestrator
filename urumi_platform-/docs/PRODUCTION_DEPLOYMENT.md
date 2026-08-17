# Production Deployment Guide - VPS with k3s

This guide walks through deploying Urumi Platform on a production VPS using k3s.

## Prerequisites

- VPS with Ubuntu 20.04+ (minimum 2GB RAM, 2 vCPU)
- Domain name with DNS access
- SSH access to VPS
- kubectl installed locally

---

## Step 1: Provision VPS

### Recommended Providers
- **DigitalOcean**: $12/month droplet (2GB RAM)
- **Linode**: $12/month Nanode
- **AWS EC2**: t3.small (free tier eligible)
- **Google Cloud**: e2-small

### Initial Setup
```bash
# SSH into VPS
ssh root@YOUR_VPS_IP

# Update system
apt update && apt upgrade -y

# Install basic tools
apt install -y curl wget git
```

---

## Step 2: Install k3s

```bash
# Install k3s (includes Traefik ingress)
curl -sfL https://get.k3s.io | sh -

# Verify installation
k3s kubectl get nodes

# Make kubectl accessible
sudo chmod 644 /etc/rancher/k3s/k3s.yaml
export KUBECONFIG=/etc/rancher/k3s/k3s.yaml

# Add to .bashrc for persistence
echo 'export KUBECONFIG=/etc/rancher/k3s/k3s.yaml' >> ~/.bashrc
```

---

## Step 3: Configure DNS

### Option A: Wildcard DNS (Recommended)
Point wildcard subdomain to VPS IP:
```
A record: *.stores.yourdomain.com -> YOUR_VPS_IP
```

### Option B: Individual DNS Records
Create A record for each store (manual):
```
A record: store-abc123.yourdomain.com -> YOUR_VPS_IP
```

### Verify DNS
```bash
# Wait 5-10 minutes for DNS propagation
nslookup store-test.stores.yourdomain.com
```

---

## Step 4: Install Helm

```bash
# Install Helm 3
curl https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-3 | bash

# Verify
helm version
```

---

## Step 5: Deploy Backend

### Install Node.js
```bash
curl -fsSL https://deb.nodesource.com/setup_18.x | bash -
apt install -y nodejs

# Verify
node --version
npm --version
```

### Clone Repository
```bash
cd /opt
git clone https://github.com/YOUR_USERNAME/urumi-platform.git
cd urumi-platform
```

### Configure Backend
```bash
cd backend
npm install

# Set production environment
export NODE_ENV=production
```

### Run Backend with PM2 (Process Manager)
```bash
# Install PM2
npm install -g pm2

# Start backend
pm2 start server.js --name urumi-backend

# Enable startup on boot
pm2 startup
pm2 save

# View logs
pm2 logs urumi-backend
```

---

## Step 6: Update Production Values

Edit `charts/woocommerce/values-prod.yaml`:

```yaml
ingress:
  className: "traefik"
  hosts:
    - host: store.stores.yourdomain.com  # Change this
      paths:
        - path: /
          pathType: Prefix

wordpressPassword: "STRONG_PASSWORD_HERE"  # Change this

mariadb:
  auth:
    rootPassword: "STRONG_ROOT_PASSWORD"  # Change this
    password: "STRONG_DB_PASSWORD"  # Change this
```

**Security Note**: Use strong passwords (16+ characters, mixed case, numbers, symbols)

---

## Step 7: Test Store Creation

### Via API
```bash
# Create store
curl -X POST http://localhost:3001/stores

# List stores
curl http://localhost:3001/stores

# Get store ID from response
STORE_ID="abc123"

# Wait 2-3 minutes, then check status
curl http://localhost:3001/stores | jq
```

### Verify Kubernetes Resources
```bash
# Check namespace
kubectl get namespaces | grep store-

# Check pods
kubectl get pods -n store-$STORE_ID

# Check ingress
kubectl get ingress -n store-$STORE_ID

# Check logs
kubectl logs -n store-$STORE_ID deployment/store-$STORE_ID-woocommerce
```

### Access Store
Open browser: `http://store-$STORE_ID.stores.yourdomain.com`

---

## Step 8: Deploy Frontend (Optional)

### Build Frontend
```bash
cd /opt/urumi-platform/frontend
npm install
npm run build
```

### Serve with Nginx
```bash
# Install Nginx
apt install -y nginx

# Copy build files
cp -r dist/* /var/www/html/

# Configure Nginx
cat > /etc/nginx/sites-available/urumi-dashboard <<EOF
server {
    listen 80;
    server_name dashboard.yourdomain.com;
    root /var/www/html;
    index index.html;

    location / {
        try_files \$uri \$uri/ /index.html;
    }

    location /api {
        proxy_pass http://localhost:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host \$host;
        proxy_cache_bypass \$http_upgrade;
    }
}
EOF

# Enable site
ln -s /etc/nginx/sites-available/urumi-dashboard /etc/nginx/sites-enabled/
nginx -t
systemctl restart nginx
```

### Update Frontend API URL
Edit `/var/www/html/assets/index-*.js`:
```javascript
// Change API URL from localhost to your domain
const API = "http://YOUR_VPS_IP:3001";
```

---

## Step 9: Enable TLS (Optional but Recommended)

### Install cert-manager
```bash
kubectl apply -f https://github.com/cert-manager/cert-manager/releases/download/v1.13.0/cert-manager.yaml

# Wait for cert-manager to be ready
kubectl wait --for=condition=ready pod -l app.kubernetes.io/instance=cert-manager -n cert-manager --timeout=90s
```

### Create ClusterIssuer
```bash
cat <<EOF | kubectl apply -f -
apiVersion: cert-manager.io/v1
kind: ClusterIssuer
metadata:
  name: letsencrypt-prod
spec:
  acme:
    server: https://acme-v02.api.letsencrypt.org/directory
    email: your-email@example.com
    privateKeySecretRef:
      name: letsencrypt-prod
    solvers:
    - http01:
        ingress:
          class: traefik
EOF
```

### Update values-prod.yaml
```yaml
ingress:
  annotations:
    cert-manager.io/cluster-issuer: "letsencrypt-prod"
  tls:
    - secretName: store-tls
      hosts:
        - store.stores.yourdomain.com
```

### Recreate Store with TLS
Delete and recreate store to apply TLS configuration.

---

## Step 10: Monitoring & Maintenance

### Check Backend Status
```bash
pm2 status
pm2 logs urumi-backend
```

### Check Kubernetes Health
```bash
kubectl get nodes
kubectl get pods -A
kubectl top nodes
kubectl top pods -A
```

### View Audit Logs
```bash
curl http://localhost:3001/audit | jq
```

### Backup Strategy
```bash
# Backup PVCs (manual)
kubectl get pvc -A

# For each store, backup WordPress files
kubectl exec -n store-$STORE_ID deployment/store-$STORE_ID-woocommerce -- tar czf /tmp/backup.tar.gz /var/www/html
kubectl cp store-$STORE_ID/store-$STORE_ID-woocommerce-xxx:/tmp/backup.tar.gz ./backup-$STORE_ID.tar.gz

# Backup MariaDB
kubectl exec -n store-$STORE_ID statefulset/store-$STORE_ID-mariadb -- mysqldump -u root -p$ROOT_PASSWORD woocommerce > backup-db-$STORE_ID.sql
```

---

## Troubleshooting

### Store stuck in Provisioning
```bash
# Check pod status
kubectl get pods -n store-$STORE_ID

# Check pod logs
kubectl logs -n store-$STORE_ID deployment/store-$STORE_ID-woocommerce

# Check events
kubectl get events -n store-$STORE_ID --sort-by='.lastTimestamp'
```

### Ingress not working
```bash
# Check Traefik
kubectl get pods -n kube-system | grep traefik

# Check ingress
kubectl describe ingress -n store-$STORE_ID

# Test from VPS
curl -H "Host: store-$STORE_ID.stores.yourdomain.com" http://localhost
```

### Database connection issues
```bash
# Check MariaDB pod
kubectl get pods -n store-$STORE_ID | grep mariadb

# Check MariaDB logs
kubectl logs -n store-$STORE_ID statefulset/store-$STORE_ID-mariadb

# Test connection
kubectl exec -n store-$STORE_ID deployment/store-$STORE_ID-woocommerce -- nc -zv store-$STORE_ID-mariadb 3306
```

### Out of resources
```bash
# Check resource usage
kubectl top nodes
kubectl top pods -A

# Check quotas
kubectl get resourcequota -A

# Delete unused stores
curl -X DELETE http://localhost:3001/stores/$STORE_ID
```

---

## Security Hardening

### Firewall
```bash
# Install UFW
apt install -y ufw

# Allow SSH, HTTP, HTTPS
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp

# Enable firewall
ufw enable
```

### Disable Root Login
```bash
# Create non-root user
adduser urumi
usermod -aG sudo urumi

# Disable root SSH
sed -i 's/PermitRootLogin yes/PermitRootLogin no/' /etc/ssh/sshd_config
systemctl restart sshd
```

### Update Regularly
```bash
# Set up automatic security updates
apt install -y unattended-upgrades
dpkg-reconfigure -plow unattended-upgrades
```

---

## Cost Optimization

### VPS Sizing
- **10 stores**: 2GB RAM, 2 vCPU ($12/month)
- **50 stores**: 4GB RAM, 4 vCPU ($24/month)
- **100 stores**: 8GB RAM, 8 vCPU ($48/month)

### Storage
- Each store uses ~2-3GB (WordPress + MariaDB)
- 50GB disk supports ~15-20 stores
- Use block storage for more capacity

### Scaling
- Vertical: Upgrade VPS size
- Horizontal: Add more VPS nodes (requires shared storage)

---

## Rollback Plan

### Rollback Helm Release
```bash
# View history
helm history store-$STORE_ID -n store-$STORE_ID

# Rollback to previous version
helm rollback store-$STORE_ID -n store-$STORE_ID

# Rollback to specific revision
helm rollback store-$STORE_ID 2 -n store-$STORE_ID
```

### Restore Backend
```bash
# Stop current version
pm2 stop urumi-backend

# Checkout previous commit
cd /opt/urumi-platform
git log --oneline
git checkout <commit-hash>

# Restart
cd backend
npm install
pm2 restart urumi-backend
```

---

## Next Steps

1. Set up monitoring (Prometheus + Grafana)
2. Configure automated backups
3. Add authentication to backend API
4. Implement CI/CD pipeline
5. Set up log aggregation (ELK stack)
6. Configure alerting (PagerDuty, Slack)

---

## Support

For issues or questions:
- Check logs: `pm2 logs urumi-backend`
- Check Kubernetes: `kubectl get pods -A`
- Review audit logs: `curl http://localhost:3001/audit`
