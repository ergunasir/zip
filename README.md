# Anonim ZIP yükleyici

Bu uygulama `.zip` dosyalarını GitHub deposunun `uploads/` klasörüne yükler. Dosya sınırı 100 MB'dir.

## Cloudflare Dashboard ile kurulum (Node.js gerekmez)

1. GitHub deposunda `main` dalının bulunduğunu doğrulayın. Boş depoda GitHub arayüzünden `uploads/.gitkeep` dosyası oluşturup `main` dalına commit edin.
2. Cloudflare'da **Workers & Pages** → Worker → **Edit code** ekranını açın.
3. `src/dashboard-worker.js` içeriğini editöre yapıştırıp **Deploy** edin.
4. Worker'ın **Settings** → **Variables and Secrets** bölümünde şu değerleri tanımlayın:
   - `GITHUB_REPOSITORY`: `ergunasir/zip` (metin değişkeni)
   - `GITHUB_BRANCH`: `main` (metin değişkeni)
   - `GITHUB_TOKEN`: yalnızca `ergunasir/zip` deposu için `Contents: Read and write` yetkili fine-grained token (secret)

Worker bağlantısı herkese açıktır; bu bağlantıya sahip kişiler ZIP yükleyebilir. Token'ı sohbet veya istemci tarafı koda koymayın.
