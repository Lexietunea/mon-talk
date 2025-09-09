// app.js - MonadTalk frontend (requires MetaMask / EVM wallet)
// Put your deployed contract address here:
const CONTRACT_ADDRESS = "0xC2Bc1Ed48666984352E45Aa284Ce5d1c98ec2ac8".toLowerCase(); // <-- REPLACE if needed

// ABI: include view/read helpers as well as events
const ABI = [
  "function createPost(string _content) public",
  "function likePost(uint256 _id) public",
  "function postCount() view returns (uint256)",
  "function getPost(uint256 _id) view returns (uint256,address,string,uint256,uint256)",
  "function getRecentPosts(uint256 _count) view returns (tuple(uint256 id,address author,string content,uint256 timestamp,uint256 likes)[])",
  "event PostCreated(uint256 indexed id,address indexed author,string content,uint256 timestamp)",
  "event PostLiked(uint256 indexed id,address indexed liker,uint256 likeCount)"
];

// DOM elements
const connectBtn = document.getElementById("connectBtn");
const walletAddress = document.getElementById("walletAddress");
const postBtn = document.getElementById("postBtn");
const postContent = document.getElementById("postContent");
const postsContainer = document.getElementById("postsContainer");
const blockHeight = document.getElementById("blockHeight");
const gasPrice = document.getElementById("gasPrice");
const totalPosts = document.getElementById("totalPosts");
const activeUsers = document.getElementById("activeUsers");
const txStatus = document.getElementById("txStatus");

let provider = null;
let signer = null;
let contract = null;
let connectedAccount = null;

// Monad testnet info (chainId 10143 -> 0x279F)
const MONAD_CHAIN_PARAMS = {
  chainId: "0x279F",
  chainName: "Monad Testnet",
  nativeCurrency: { name: "MON", symbol: "MON", decimals: 18 },
  rpcUrls: ["https://testnet-rpc.monad.xyz"],
  blockExplorerUrls: ["https://testnet.explorer.monad.xyz"]
};

function initApp() {
  connectBtn.addEventListener("click", connectWallet);
  postBtn.addEventListener("click", createPost);

  // Static placeholders until we connect
  blockHeight.textContent = "-";
  gasPrice.textContent = "-";
  totalPosts.textContent = "-";
  activeUsers.textContent = "-";

  console.log("App initialized");
}

// ensure correct chain (attempt to switch or add)
async function ensureCorrectNetwork() {
  if (!window.ethereum) return false;
  try {
    const chainId = await window.ethereum.request({ method: "eth_chainId" });
    console.log("Current chainId:", chainId);
    if (chainId !== MONAD_CHAIN_PARAMS.chainId) {
      try {
        await window.ethereum.request({
          method: "wallet_switchEthereumChain",
          params: [{ chainId: MONAD_CHAIN_PARAMS.chainId }]
        });
        console.log("Switched to Monad testnet");
        return true;
      } catch (switchErr) {
        // try to add
        try {
          await window.ethereum.request({
            method: "wallet_addEthereumChain",
            params: [MONAD_CHAIN_PARAMS]
          });
          console.log("Added Monad testnet to wallet");
          return true;
        } catch (addErr) {
          console.warn("User denied chain add/switch or wallet doesn't support it", addErr);
          return false;
        }
      }
    }
    return true;
  } catch (err) {
    console.error("Error checking chainId", err);
    return false;
  }
}

async function connectWallet() {
  if (!window.ethereum) {
    alert("No EVM wallet detected. Please install MetaMask (or Rabby) and try again.");
    return;
  }

  // try to switch/add chain first (user may be on wrong chain)
  await ensureCorrectNetwork();

  try {
    provider = new ethers.providers.Web3Provider(window.ethereum, "any");
    await provider.send("eth_requestAccounts", []);
    signer = provider.getSigner();
    connectedAccount = (await signer.getAddress()).toLowerCase();

    // Initialize contract (signer -> write & read)
    contract = new ethers.Contract(CONTRACT_ADDRESS, ABI, signer);

    console.log("Connected account:", connectedAccount);
    walletAddress.textContent = `${connectedAccount.slice(0,6)}...${connectedAccount.slice(-4)}`;
    connectBtn.textContent = "Connected";
    connectBtn.disabled = true;

    // enable posting UI
    postBtn.disabled = false;
    postContent.disabled = false;

    // set up listeners & load recent posts
    listenForContractEvents();
    await loadRecentPosts();        // fetch recent posts after connecting
    await refreshNetworkStats();    // optional stats
    showNotification("Wallet connected: " + walletAddress.textContent);
  } catch (err) {
    console.error("connectWallet error", err);
    alert("Wallet connection failed: " + (err?.message || err));
  }
}

async function createPost() {
  const content = postContent.value.trim();
  if (!content) {
    showNotification("Please enter some content before posting.");
    return;
  }
  if (!contract) {
    showNotification("Please connect your wallet first.");
    return;
  }

  try {
    txStatus.textContent = "Sending transaction… (wallet will pop up)";
    postBtn.disabled = true;

    const tx = await contract.createPost(content);
    showNotification("Transaction sent. Waiting for confirmation...");
    await tx.wait();
    // PostCreated event will trigger UI update via event listener
    txStatus.textContent = "Post confirmed!";
    postContent.value = "";
    postBtn.disabled = false;
    setTimeout(()=> txStatus.textContent = "", 3000);
  } catch (err) {
    console.error("createPost error", err);
    showNotification("Transaction failed: " + (err?.message || err));
    postBtn.disabled = false;
    txStatus.textContent = "";
  }
}

async function likePost(postId, likeCountEl) {
  if (!contract) { showNotification("Connect wallet first"); return; }
  try {
    const tx = await contract.likePost(postId);
    showNotification("Like tx sent; waiting confirmation...");
    await tx.wait();
    showNotification("Like confirmed");
    // UI update will come from PostLiked event
  } catch (err) {
    console.error("likePost err", err);
    showNotification("Like failed: " + (err?.message || err));
  }
}

// Add post DOM
function addPostToUI(id, author, content, timestamp, likes = 0) {
  // avoid duplicates: if element for this id exists, skip or update
  if (postsContainer.querySelector(`[data-post-id="${id}"]`)) {
    return;
  }

  const postEl = document.createElement("div");
  postEl.className = "post";
  postEl.dataset.postId = id;

  const timeStr = new Date(Number(timestamp) * 1000).toLocaleString();
  const authorShort = author ? `${author.slice(0,6)}...${author.slice(-4)}` : "unknown";

  postEl.innerHTML = `
    <div class="post-header">
      <div class="user-info">
        <div class="avatar">${authorShort.slice(2,4).toUpperCase()}</div>
        <div>${authorShort}</div>
      </div>
      <div class="timestamp">${timeStr}</div>
    </div>
    <div class="post-content"></div>
    <div class="post-footer">
      <div class="likes"><button class="like-btn">❤️</button> <span class="like-count">${likes}</span></div>
      <div>Post ID: ${id}</div>
    </div>
  `;

  postEl.querySelector(".post-content").textContent = content;

  // attach like handler
  const likeBtn = postEl.querySelector(".like-btn");
  const likeCountEl = postEl.querySelector(".like-count");
  likeBtn.addEventListener("click", () => likePost(Number(id), likeCountEl));

  // prepend to feed
  postsContainer.prepend(postEl);
}

// Listen for contract events (live)
function listenForContractEvents() {
  if (!contract) return;
  // Remove previous listeners to avoid duplicates
  try { contract.removeAllListeners("PostCreated"); } catch(e){ }
  try { contract.removeAllListeners("PostLiked"); } catch(e){ }

  contract.on("PostCreated", (id, author, content, timestamp) => {
    const numId = id.toString();
    console.log("Event PostCreated:", numId, author, content);
    addPostToUI(numId, author, content, timestamp.toString(), 0);
    const curTotal = Number(totalPosts.textContent) || 0;
    totalPosts.textContent = curTotal + 1;
  });

  contract.on("PostLiked", (id, liker, likeCount) => {
    const numId = id.toString();
    console.log("Event PostLiked:", numId, liker, likeCount.toString());
    const p = postsContainer.querySelector(`[data-post-id="${numId}"]`);
    if (p) {
      const lc = p.querySelector(".like-count");
      lc.textContent = likeCount.toString();
    }
  });

  console.log("Contract event listeners registered");
}

// Load recent posts (tries getRecentPosts, otherwise falls back to postCount + getPost)
async function loadRecentPosts() {
  if (!contract) {
    console.warn("No contract instance for loading posts");
    return;
  }

  try {
    // try getRecentPosts first (some contracts expose it)
    if (typeof contract.getRecentPosts === "function") {
      console.log("Using getRecentPosts()");
      const recent = await contract.getRecentPosts(50); // last 50 (or less)
      // recent is array of tuples
      for (let i = recent.length - 1; i >= 0; i--) {
        const p = recent[i];
        // p: [id, author, content, timestamp, likes] or object depending on solidity version
        const id = p.id ? p.id.toString() : p[0].toString();
        const author = p.author ? p.author : p[1];
        const content = p.content ? p.content : p[2];
        const timestamp = p.timestamp ? p.timestamp.toString() : p[3].toString();
        const likes = p.likes ? p.likes.toString() : (p[4] ? p[4].toString() : "0");
        addPostToUI(id, author, content, timestamp, Number(likes));
      }
      totalPosts.textContent = (recent.length).toString();
      return;
    }
  } catch (err) {
    console.warn("getRecentPosts not available or failed:", err);
    // fallback below
  }

  // fallback: use postCount and getPost
  try {
    if (typeof contract.postCount === "function") {
      const countBn = await contract.postCount();
      const count = Number(countBn.toString());
      console.log("postCount:", count);
      // we'll load up to last 50 posts
      const toLoad = Math.min(count, 50);
      for (let i = count; i > count - toLoad; i--) {
        try {
          const p = await contract.getPost(i);
          // p is a tuple (id, author, content, timestamp, likes)
          const id = p[0].toString();
          const author = p[1];
          const content = p[2];
          const timestamp = p[3].toString();
          const likes = p[4].toString();
          addPostToUI(id, author, content, timestamp, Number(likes));
        } catch (inner) {
          console.warn("getPost failed for id", i, inner);
        }
      }
      totalPosts.textContent = count.toString();
      return;
    } else {
      console.warn("Contract does not expose postCount/getPost or getRecentPosts");
    }
  } catch (err) {
    console.error("Failed to load posts:", err);
  }
}

// Basic provider stats
async function refreshNetworkStats() {
  if (!provider) return;
  try {
    const block = await provider.getBlockNumber();
    blockHeight.textContent = block.toLocaleString();
    const gp = await provider.getGasPrice();
    gasPrice.textContent = ethers.utils.formatUnits(gp, "gwei") + " gwei";
  } catch (err) {
    console.warn("refreshNetworkStats error", err);
  }
}

// small UI notification
function showNotification(msg) {
  console.log("NOTIF:", msg);
  const n = document.createElement("div");
  n.style.position = "fixed";
  n.style.right = "20px";
  n.style.bottom = "20px";
  n.style.background = "#7B3FE4";
  n.style.color = "white";
  n.style.padding = "10px 14px";
  n.style.borderRadius = "10px";
  n.style.boxShadow = "0 6px 20px rgba(0,0,0,0.2)";
  n.textContent = msg;
  document.body.appendChild(n);
  setTimeout(()=> { n.style.opacity = "0"; n.style.transition = "opacity 0.4s"; setTimeout(()=> n.remove(),400); }, 3000);
}

// startup
window.addEventListener("load", initApp);
