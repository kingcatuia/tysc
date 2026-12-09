// Factory of the platform connectors. The modules are loaded lazily: a platform that is never started costs nothing
// (important on low-end phones running the Bridge under Termux).

/**
 * @param {string} name twitch | youtube | kick | tiktok
 * @param {Record<string, any>} options
 * @param {ConstructorParameters<typeof import('./base.js').PlatformClient>[2]} [deps]
 * @returns {Promise<import('./base.js').PlatformClient>}
 */
export async function createClient(name, options, deps) {
  switch (name) {
    case 'twitch': {
      const { TwitchClient } = await import('./twitch.js');
      return new TwitchClient(/** @type {any} */ (options), deps);
    }
    case 'youtube': {
      const { YouTubeClient } = await import('./youtube.js');
      return new YouTubeClient(/** @type {any} */ (options), deps);
    }
    case 'kick': {
      const { KickClient } = await import('./kick.js');
      return new KickClient(/** @type {any} */ (options), deps);
    }
    case 'tiktok': {
      const { TikTokClient } = await import('./tiktok.js');
      return new TikTokClient(/** @type {any} */ (options), deps);
    }
    default:
      throw new Error('unknown platform: ' + name);
  }
}
