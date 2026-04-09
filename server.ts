import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import axios from "axios";
import * as cheerio from "cheerio";
import cors from "cors";
import { wrapper } from "axios-cookiejar-support";
import { CookieJar } from "tough-cookie";
import { spawn } from "child_process";

async function startServer() {
  const app = express();
  const PORT = 3000;

  // Initialize axios with cookie support
  const jar = new CookieJar();
  const client = wrapper(axios.create({ jar }));

  app.use(cors());
  app.use(express.json());

  // Try to install Python dependencies in background
  try {
    console.log("[System] Checking Python dependencies...");
    const { exec } = await import("child_process");
    exec("pip install --user beautifulsoup4 requests", (err, stdout, stderr) => {
      if (err) console.log("[System] Python dependency auto-install skipped or failed (Normal in some environments)");
      else console.log("[System] Python dependencies verified/installed");
    });
  } catch (e) {
    console.log("[System] Python dependency check failed");
  }

  // API Route for scraping
  app.post("/api/scrape", async (req, res) => {
    const { query, stores, proxy, scraperApiKey: userApiKey } = req.body;
    
    // Use user provided key or fallback to the one provided in chat
    const scraperApiKey = userApiKey || process.env.SCRAPER_API_KEY || "71bbb4e424901d7dc5a2ff94e991bd80";
    
    if (!query || !stores || !Array.isArray(stores)) {
      return res.status(400).json({ error: "Invalid request parameters" });
    }

    // Try Python Scraper First
    const runPythonScraper = (): Promise<any[]> => {
      return new Promise((resolve, reject) => {
        console.log(`[Python Engine] Starting scrape for: "${query}"`);
        const py = spawn("python3", ["scraper.py"]);
        let dataString = "";
        let errorString = "";

        py.stdin.write(JSON.stringify({ query, stores, proxy, scraperApiKey }));
        py.stdin.end();

        py.stdout.on("data", (data) => {
          dataString += data.toString();
        });

        py.stderr.on("data", (data) => {
          errorString += data.toString();
        });

        py.on("close", (code) => {
          if (code !== 0) {
            console.error(`[Python Engine] Error (Code ${code}): ${errorString}`);
            reject(new Error(`Python process exited with code ${code}`));
          } else {
            try {
              const parsed = JSON.parse(dataString);
              console.log(`[Python Engine] Successfully retrieved data for ${parsed.length} stores`);
              resolve(parsed);
            } catch (e) {
              console.error(`[Python Engine] JSON Parse Error: ${dataString}`);
              reject(e);
            }
          }
        });
      });
    };

    try {
      const pythonResults = await runPythonScraper();
      // If python returns results with products, use them. 
      // If it returns errors or no products, we might still want to try Node fallback for those specific stores.
      if (pythonResults && Array.isArray(pythonResults) && pythonResults.some(r => r.products && r.products.length > 0)) {
        return res.json(pythonResults);
      }
      console.log("[Python Engine] No products found, falling back to Node Engine...");
    } catch (error) {
      console.error("[Python Engine] Failed or not available, falling back to Node Engine:", error);
    }

    const results = [];

    const userAgents = [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36",
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:109.0) Gecko/20100101 Firefox/121.0",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Safari/605.1.15"
    ];

    for (const store of stores) {
      if (!store.enabled) continue;

      try {
        // Random delay to simulate human behavior
        await new Promise(resolve => setTimeout(resolve, Math.random() * 2000 + 500));

        let targetUrl = store.url.replace("{query}", encodeURIComponent(query));
        
        // Fix common URL issues (e.g. trailing slash before query params)
        if (targetUrl.includes("/?")) {
          targetUrl = targetUrl.replace("/?", "?");
        }

        if (!targetUrl.startsWith("http")) {
          targetUrl = `https://${targetUrl}`;
        }

        const randomUA = userAgents[Math.floor(Math.random() * userAgents.length)];

        let response;
        
        // If ScraperAPI key is provided, use it as a proxy service
        if (scraperApiKey) {
          // Use UAE proxies and premium mode for better success with UAE retailers
          const scraperUrl = `http://api.scraperapi.com?api_key=${scraperApiKey}&url=${encodeURIComponent(targetUrl)}&render=true&country_code=ae&premium=true`;
          console.log(`[ScraperAPI] Fetching ${store.name} via UAE Premium Proxy...`);
          response = await axios.get(scraperUrl, { timeout: 60000 }); // Increase to 60s
        } else {
          const config: any = {
            headers: {
              "User-Agent": randomUA,
              "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
              "Accept-Language": "en-US,en;q=0.9,ar;q=0.8",
              "Accept-Encoding": "gzip, deflate, br",
              "Referer": new URL(targetUrl).origin,
              "Connection": "keep-alive",
              "Cache-Control": "max-age=0",
              "Sec-Ch-Ua": '"Not_A Brand";v="8", "Chromium";v="120", "Google Chrome";v="120"',
              "Sec-Ch-Ua-Mobile": "?0",
              "Sec-Ch-Ua-Platform": '"Windows"',
              "Sec-Fetch-Dest": "document",
              "Sec-Fetch-Mode": "navigate",
              "Sec-Fetch-Site": "cross-site",
              "Sec-Fetch-User": "?1",
              "Upgrade-Insecure-Requests": "1"
            },
            timeout: 30000, // Increase to 30s for direct requests
            validateStatus: () => true // Don't throw on 404/405, handle manually
          };

          // Add proxy if provided
          if (proxy) {
            try {
              // Simple proxy support (expects http://user:pass@host:port)
              const [protocol, rest] = proxy.split("://");
              const [auth, hostPort] = rest.split("@");
              const [user, pass] = auth.split(":");
              const [host, port] = hostPort.split(":");
              
              config.proxy = {
                host,
                port: parseInt(port),
                auth: { username: user, password: pass }
              };
            } catch (e) {
              console.error("Invalid proxy format, skipping proxy");
            }
          }

          response = await client.get(targetUrl, config);
        }

        if (response.status !== 200) {
          results.push({
            storeName: store.name,
            products: [],
            error: `HTTP ${response.status}: ${response.statusText}`
          });
          continue;
        }

        const $ = cheerio.load(response.data);
        let products = [];

        const scrapeWithSelectors = (sel: string, nameSel: string, priceSel: string, imgSel: string) => {
          const found: any[] = [];
          $(sel).each((i, el) => {
            if (i >= 12) return false;
            const name = $(el).find(nameSel).text().trim();
            const priceText = $(el).find(priceSel).text().trim();
            let image = $(el).find(imgSel).attr("src") || 
                        $(el).find(imgSel).attr("data-src") ||
                        $(el).find(imgSel).attr("data-lazy-src") ||
                        $(el).find(imgSel).attr("srcset")?.split(" ")[0];
            
            // If no image found with specific selector, try any img inside
            if (!image) {
              image = $(el).find("img").first().attr("src") || 
                      $(el).find("img").first().attr("data-src");
            }

            const priceMatch = priceText.match(/[\d,.]+/);
            let price = 0;
            if (priceMatch) {
              price = parseFloat(priceMatch[0].replace(/,/g, ""));
            }

            if (name && price > 0) {
              if (image && !image.startsWith("http")) {
                const urlObj = new URL(targetUrl);
                image = `${urlObj.origin}${image.startsWith("/") ? "" : "/"}${image}`;
              }
              
              // Try to find product link
              let productUrl = $(el).find("a").first().attr("href") || $(el).attr("href");
              if (productUrl && !productUrl.startsWith("http")) {
                const urlObj = new URL(targetUrl);
                productUrl = `${urlObj.origin}${productUrl.startsWith("/") ? "" : "/"}${productUrl}`;
              }

              found.push({
                name,
                price,
                currency: "AED",
                image: image || `https://picsum.photos/seed/${encodeURIComponent(name)}/200/200`,
                storeName: store.name,
                url: productUrl || targetUrl
              });
            }
          });
          return found;
        };

        // Try user-provided selectors first
        products = scrapeWithSelectors(store.selector, store.nameSelector, store.priceSelector, store.imageSelector);

        // Fallback to common selectors if nothing found
        if (products.length === 0) {
          const fallbacks = [
            { s: ".product-item", n: ".product-item-name", p: ".price", i: "img" },
            { s: ".product", n: ".title", p: ".price", i: "img" },
            { s: ".item", n: ".name", p: ".price", i: "img" },
            { s: "li", n: "h3", p: ".price", i: "img" },
            { s: "div[class*='product']", n: "h2,h3", p: "span[class*='price']", i: "img" }
          ];
          for (const fb of fallbacks) {
            products = scrapeWithSelectors(fb.s, fb.n, fb.p, fb.i);
            if (products.length > 0) break;
          }
        }

        results.push({
          storeName: store.name,
          products,
          error: products.length === 0 ? "No products found. Please check selectors or site structure." : null
        });
      } catch (error) {
        console.error(`Error scraping ${store.name}:`, error.message);
        results.push({
          storeName: store.name,
          products: [],
          error: error.message
        });
      }
    }

    res.json(results);
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
