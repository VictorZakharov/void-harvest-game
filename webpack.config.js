const path = require('path');
const webpack = require('webpack');
const HtmlWebpackPlugin = require('html-webpack-plugin');
const MiniCssExtractPlugin = require('mini-css-extract-plugin');
const { PwaPlugin } = require('./scripts/pwa-plugin.js');

// Cassette (cassette.gg) needs its SDK as the very first script in <head>
// (it swaps browser storage for cloud saves before anything reads it) and
// a cassette.json manifest next to index.html. See CASSETTE.md.
const CASSETTE_SDK = 'https://cassette.gg/sdk/v2-shim.js';
// Cassette's controls tab defaults to the top-right corner, over the minimap; top-left has only the FPS counter.
// Leaderboards and achievements are declared once in js/cassette/progress.json, which the game imports too.
const CASSETTE_MANIFEST = { entry: 'index.html', player: { handle: 'top-left' }, ...require('./js/cassette/progress.json') };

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

module.exports = (env = {}, argv) => {
    const isProduction = argv.mode === 'production';
    // `--env cassette`: the cassette.gg build (SDK, Cassette's rooms, dist-cassette/).
    // Otherwise production is the site's build (dist/), which the game's own server
    // (server/relay.mjs) serves on Dokci, rooms over that server at the page's host.
    const isCassette = !!env.cassette;

    return {
        mode: isProduction ? 'production' : 'development',
        entry: './js/main.js',
        output: {
            path: path.resolve(__dirname, isCassette ? 'dist-cassette' : 'dist'),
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
                // The site's build: rooms over the game's relay at the page's own host
                __RELAY_ROOMS__: JSON.stringify(isProduction && !isCassette),
                // Dev server: online co-op between browser tabs (js/net/LocalRooms.js)
                __LOCAL_ROOMS__: JSON.stringify(!isProduction && !isCassette),
                // Shader error checks (getProgramInfoLog on each program's first
                // use) make the driver finish compiling on the spot: dev only
                __DEV__: JSON.stringify(!isProduction),
                // The site's build installs as an app and plays offline (scripts/pwa-plugin.js, js/ui/Pwa.js)
                __PWA__: JSON.stringify(isProduction && !isCassette),
            }),
            ...(isCassette ? [new CassettePlugin()] : []),
            new HtmlWebpackPlugin({
                template: './index.html',
                inject: 'body',
            }),
            ...(isProduction && !isCassette ? [new PwaPlugin()] : []),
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
