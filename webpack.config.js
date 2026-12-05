const path = require('path');
const webpack = require('webpack');
const HtmlWebpackPlugin = require('html-webpack-plugin');
const MiniCssExtractPlugin = require('mini-css-extract-plugin');

// Cassette (cassette.gg) needs its SDK as the very first script in <head>
// (it swaps browser storage for cloud saves before anything reads it) and
// a cassette.json manifest next to index.html. See CASSETTE.md.
const CASSETTE_SDK = 'https://cassette.gg/sdk/v2-shim.js';
// Cassette's controls tab defaults to the top-right corner, over the minimap; top-left has only the FPS counter.
const CASSETTE_MANIFEST = { entry: 'index.html', player: { handle: 'top-left' } };

class CassettePlugin {
    apply(compiler) {
        compiler.hooks.compilation.tap('CassettePlugin', (compilation) => {
            HtmlWebpackPlugin.getHooks(compilation).alterAssetTagGroups.tap('CassettePlugin', (data) => {
                data.headTags.unshift(HtmlWebpackPlugin.createHtmlTagObject('script', { src: CASSETTE_SDK }));
                return data;
            });
            compilation.hooks.processAssets.tap(
                { name: 'CassettePlugin', stage: webpack.Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL },
                () => {
                    compilation.emitAsset('cassette.json',
                        new webpack.sources.RawSource(JSON.stringify(CASSETTE_MANIFEST, null, 2) + '\n'));
                }
            );
        });
    }
}

// The plain production build (Netlify) plays online through Dokci's relay,
// with its Online button shown only while that relay answers (RelayRooms.probe).
// A Netlify deploy preview of PR N uses PR N's Dokci preview (the same code on
// both ends); every other build uses production's. RELAY_URL overrides both.
const RELAY_HOST = 'vh.wellscoped.dev';
function netlifyRelayUrl() {
    if (process.env.RELAY_URL) return process.env.RELAY_URL;
    const pr = process.env.CONTEXT === 'deploy-preview' && /^\d+$/.test(process.env.REVIEW_ID || '')
        ? `pr-${process.env.REVIEW_ID}.` : '';
    return `wss://${pr}${RELAY_HOST}/rooms`;
}

module.exports = (env = {}, argv) => {
    const isProduction = argv.mode === 'production';
    // `--env cassette`: the cassette.gg build (SDK, online rooms, dist-cassette/)
    const isCassette = !!env.cassette;
    // `--env online`: the game's own online build (rooms over server/relay.mjs,
    // dist-online/), which Dokci serves: online co-op without Cassette
    const isOnline = !!env.online && !isCassette;

    return {
        mode: isProduction ? 'production' : 'development',
        entry: './js/main.js',
        output: {
            path: path.resolve(__dirname, isCassette ? 'dist-cassette' : isOnline ? 'dist-online' : 'dist'),
            filename: isProduction ? 'game.[contenthash:8].js' : 'game.js',
            clean: true,
        },
        module: {
            rules: [
                {
                    // Bundled fonts (js/main.js): woff2 only is enough for every browser the game runs in
                    test: /\.woff2?$/,
                    type: 'asset/resource',
                    generator: { filename: 'fonts/[name].[contenthash:8][ext]' },
                },
                {
                    test: /\.css$/,
                    use: [
                        isProduction ? MiniCssExtractPlugin.loader : 'style-loader',
                        'css-loader'
                    ],
                },
                {
                    test: /\.scss$/,
                    use: [
                        isProduction ? MiniCssExtractPlugin.loader : 'style-loader',
                        'css-loader',
                        'sass-loader'
                    ],
                },
            ],
        },
        plugins: [
            new webpack.DefinePlugin({
                __CASSETTE__: JSON.stringify(isCassette),
                // Rooms over the game's relay: the online build's own host, or Dokci's (Netlify)
                __RELAY_ROOMS__: JSON.stringify(isProduction && !isCassette),
                __RELAY_URL__: JSON.stringify(isProduction && !isCassette && !isOnline ? netlifyRelayUrl() : null),
                // Dev server: online co-op between browser tabs (js/net/LocalRooms.js)
                __LOCAL_ROOMS__: JSON.stringify(!isProduction && !isCassette && !isOnline),
                // Shader error checks (getProgramInfoLog on each program's first
                // use) make the driver finish compiling on the spot: dev only
                __DEV__: JSON.stringify(!isProduction),
            }),
            ...(isCassette ? [new CassettePlugin()] : []),
            new HtmlWebpackPlugin({
                template: './index.html',
                inject: 'body',
            }),
            ...(isProduction ? [
                new MiniCssExtractPlugin({
                    filename: 'styles.[contenthash:8].css',
                }),
            ] : []),
        ],
        devtool: isProduction ? 'source-map' : 'eval-source-map',
        devServer: {
            static: false, // Serve from memory, not from disk
            port: 3000,
            open: true,
            hot: true,
            compress: true,
            devMiddleware: {
                writeToDisk: false, // Don't write files to disk in dev mode
            },
        },
    };
};
