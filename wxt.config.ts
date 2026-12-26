import { defineConfig } from 'wxt';

// See https://wxt.dev/api/config.html
export default defineConfig({
  modules: ['@wxt-dev/module-vue'],
  hooks: {
    'build:publicAssets'(_, files) {
      // The original backup includes a nested, unused second dictionary.
      for (let i = files.length - 1; i >= 0; i--) {
        if (files[i].relativeDest.startsWith('ecdict-index/ecdict-index/')) files.splice(i, 1);
      }
    }
  },
  manifest: {
    name: 'Book Club · 网页与字幕翻译',
    version: '0.2.9',
    description: '使用 Book Club 查词、翻译网页和 YouTube 字幕，支持 Anki 采集。',
    permissions: ['storage', 'contextMenus', 'scripting', 'activeTab'],
    // The options page requests only the host selected by the user.
    optional_host_permissions: ['https://*/*', 'http://localhost/*'],
    host_permissions: [
      'http://127.0.0.1/*',
      'https://api.deepseek.com/*',
      'https://books-club.cn/*',
      'https://youtube.com/*',
      'https://*.youtube.com/*',
      'https://youtube-nocookie.com/*',
      'https://*.youtube-nocookie.com/*'
    ],
    action: {
      default_title: 'Book Club · 网页与字幕翻译',
      default_icon: { 16: 'icon/16.png', 32: 'icon/32.png', 48: 'icon/48.png' },
      default_popup: 'popup.html'
    },
    options_page: 'options.html',
    commands: {
      'capture-example': {
        suggested_key: {
          default: 'Ctrl+Shift+L'
        },
        description: '采集选中文字所在短句并发送到 Anki'
      },
      'capture-meaning': {
        suggested_key: {
          default: 'Ctrl+Shift+K'
        },
        description: '翻译单词'
      },
      'capture-translate-sentence': {
        suggested_key: {
          default: 'Ctrl+Shift+S'
        },
        description: '翻译整句'
      },
      'capture-parse-sentence': {
        suggested_key: {
          default: 'Ctrl+Shift+U'
        },
        description: '句子解析'
      }
    },
    web_accessible_resources: [
      {
        resources: ['assets/audio-waves.png'],
        matches: ['<all_urls>']
      },
      {
        resources: ['injected.js'],
        matches: [
          'https://youtube.com/*',
          'https://*.youtube.com/*',
          'https://youtube-nocookie.com/*',
          'https://*.youtube-nocookie.com/*'
        ]
      }
    ]
  }
});
