// WaxCore project creator. Run from the launcher folder with Node.js.
// Writes a separate sibling project; never overwrites existing source files.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawnSync} = require('node:child_process');
const launcher = process.cwd();
const root = path.resolve(launcher, '..', 'waxcore');
const files = {
  "settings.gradle": "pluginManagement {\n    repositories {\n        maven { url = 'https://maven.fabricmc.net/' }\n        gradlePluginPortal()\n        mavenCentral()\n    }\n}\nrootProject.name = 'waxcore'\n",
  "build.gradle": "plugins {\n    id 'net.fabricmc.fabric-loom-remap' version '1.14.10'\n}\nversion = '1.0.0'\ngroup = 'io.github.waxdy16'\nbase { archivesName = 'waxcore-fabric-1.21.11' }\nrepositories { mavenCentral() }\ndependencies {\n    minecraft 'com.mojang:minecraft:1.21.11'\n    mappings 'net.fabricmc:yarn:1.21.11+build.6:v2'\n    modImplementation 'net.fabricmc:fabric-loader:0.18.4'\n    modImplementation 'net.fabricmc.fabric-api:fabric-api:0.141.1+1.21.11'\n}\njava {\n    sourceCompatibility = JavaVersion.VERSION_21\n    targetCompatibility = JavaVersion.VERSION_21\n}\ntasks.withType(JavaCompile).configureEach {\n    options.release = 21\n    options.encoding = 'UTF-8'\n}\nloom {\n    runs {\n        client { vmArg '-Dwaxlauncher.nametag=true' }\n    }\n}\n",
  "gradle.properties": "org.gradle.jvmargs=-Xmx2G\norg.gradle.parallel=false\n",
  ".gitignore": ".gradle/\nbuild/\nrun/\n.idea/\n*.iml\n",
  "gradle/wrapper/gradle-wrapper.properties": "distributionBase=GRADLE_USER_HOME\ndistributionPath=wrapper/dists\ndistributionUrl=https\\://services.gradle.org/distributions/gradle-9.2.1-bin.zip\ndistributionSha256Sum=72f44c9f8ebcb1af43838f45ee5c4aa9c5444898b3468ab3f4af7b6076c5bc3f\nnetworkTimeout=60000\nvalidateDistributionUrl=true\nzipStoreBase=GRADLE_USER_HOME\nzipStorePath=wrapper/dists\n",
  "src/main/resources/fabric.mod.json": "{\n  \"schemaVersion\": 1,\n  \"id\": \"waxcore\",\n  \"version\": \"1.0.0\",\n  \"name\": \"WaxCore\",\n  \"description\": \"Local third-person nametag for WaxLauncher.\",\n  \"environment\": \"client\",\n  \"mixins\": [\n    \"waxcore.mixins.json\"\n  ],\n  \"depends\": {\n    \"fabricloader\": \">=0.18.4\",\n    \"minecraft\": \"1.21.11\",\n    \"java\": \">=21\",\n    \"fabric-resource-loader-v1\": \"*\"\n  }\n}",
  "src/main/resources/waxcore.mixins.json": "{\n  \"required\": true,\n  \"package\": \"io.github.waxdy16.waxcore.mixin\",\n  \"compatibilityLevel\": \"JAVA_21\",\n  \"client\": [\n    \"PlayerEntityRendererMixin\"\n  ],\n  \"injectors\": {\n    \"defaultRequire\": 1\n  }\n}",
  "src/main/resources/assets/waxcore/font/mark.json": "{\n  \"providers\": [\n    {\n      \"type\": \"bitmap\",\n      \"file\": \"waxcore:font/wax-mark.png\",\n      \"ascent\": 7,\n      \"height\": 8,\n      \"chars\": [\n        \"\\ue000\"\n      ]\n    }\n  ]\n}",
  "src/main/java/io/github/waxdy16/waxcore/mixin/PlayerEntityRendererMixin.java": "package io.github.waxdy16.waxcore.mixin;\n\nimport net.minecraft.client.MinecraftClient;\nimport net.minecraft.client.render.entity.PlayerEntityRenderer;\nimport net.minecraft.client.render.entity.state.PlayerEntityRenderState;\nimport net.minecraft.entity.PlayerLikeEntity;\nimport net.minecraft.text.Style;\nimport net.minecraft.text.StyleSpriteSource;\nimport net.minecraft.text.Text;\nimport net.minecraft.util.Identifier;\nimport net.minecraft.util.math.Vec3d;\nimport org.spongepowered.asm.mixin.Mixin;\nimport org.spongepowered.asm.mixin.Unique;\nimport org.spongepowered.asm.mixin.injection.At;\nimport org.spongepowered.asm.mixin.injection.Inject;\nimport org.spongepowered.asm.mixin.injection.callback.CallbackInfo;\n\n@Mixin(PlayerEntityRenderer.class)\npublic abstract class PlayerEntityRendererMixin {\n    @Unique\n    private static final boolean WAX_ENABLED = Boolean.getBoolean(\"waxlauncher.nametag\");\n    @Unique\n    private static final Style WAX_MARK = Style.EMPTY.withFont(\n        new StyleSpriteSource.Font(Identifier.of(\"waxcore\", \"mark\")));\n\n    @Inject(method = \"updateRenderState(Lnet/minecraft/entity/PlayerLikeEntity;Lnet/minecraft/client/render/entity/state/PlayerEntityRenderState;F)V\", at = @At(\"TAIL\"))\n    private void waxcore$ownNametag(PlayerLikeEntity entity, PlayerEntityRenderState state,\n                                    float tickProgress, CallbackInfo ci) {\n        if (!WAX_ENABLED) return;\n        MinecraftClient client = MinecraftClient.getInstance();\n        if (client.player == null || entity != client.player || client.options.hudHidden\n                || client.options.getPerspective().isFirstPerson() || state.invisible) return;\n        state.displayName = Text.empty()\n                .append(Text.literal(\"\\uE000\").setStyle(WAX_MARK))\n                .append(Text.literal(\" \")).append(entity.getName());\n        if (state.nameLabelPos == null) {\n            state.nameLabelPos = new Vec3d(0, state.height, 0);\n        }\n    }\n}\n"
};
function write(rel, data) {
  const p = path.join(root,rel);
  fs.mkdirSync(path.dirname(p),{recursive:true});
  if (fs.existsSync(p)) {
    if (!fs.readFileSync(p).equals(Buffer.from(data))) throw Error('Existing file differs; not overwriting: '+p);
    return;
  }
  fs.writeFileSync(p,data,{flag:'wx'});
}
async function main(){
  if (!fs.existsSync(path.join(launcher,'main.js')) || !fs.existsSync(path.join(launcher,'package.json'))) throw Error('Run inside your launcher folder.');
  for(const [rel,data] of Object.entries(files)) write(rel,data+'\n');
  write('src/main/resources/assets/waxcore/textures/font/wax-mark.png',Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAD4AAAAgCAYAAABKHcuvAAAFnklEQVR4nM2ZXWhcVRDH5+4mtqkVbTS2abSWIEEElaptrKhQkaCCfbJWRaiiFau0SPzA1lpREPsQtVgFS0VQ6INIROqrtFr8wFqEIkKJGI0WrbFoS2PTJLv78+HOeGZPdrObzcc6cDl3z5mZM/8zc+bM2SsyRQISoGGC8cxU55gJSmoVBBIRySRJknd9V4jIchFpF5EhEfkoSZIjQJIkCVO2tt4EZN17C7AJOAgUKKZ/gOUaFbPueZsXaNAna+1kFWXcewvwAvC7A5oDRvU5rX3vKH/Z7TCdpGCzlcBVbQzQkCRJThVuEJFnRKTNhiXdNlkR8Z4tTM7s2kmdkujWy2tfk4h0iMg1IrJMRJaIyLCIvF8RuCpEQa8UkR4RuT5iGxKR/SJyoYh0SliIjIgcmAZcE9lXlGuAZhG5RURuE5EuEVmsrCMickif05WUZq3VsM5p+I5qewx4HliqfC9r/xnd738ACzT8ak6klezT98uAV4Ff3db7E3gDWAXMr1Zpg7btwH5VNOKAvwK0Ov5FwHEFbHxbTFcp8LUuiE+WwMUK7pQD/D2wHjg3krNEVzrROtBd6jUP+gtgheOdq+1rkbcHgHN0soyBJGRanyirzrKRlx9x9gH8BmwE5nl+fSZeYAf6YSBPOKLywHOE8G/UJwE6SLN4nrAN7jV9EegGN9cFwNnR/GUNdLa1Ansppj3ARZ636mhyip+OvDwA3KxjFi6J4//QeRvgM8KxMg40sEwNHwR+Bm4371Rh20qVQZ0yBKyvCXCk+ClVOqztPmCxjjUSwtb4VynfGGnyGwOu9kbo06h9a0gLGzMc4Btb1BJ2+bnuJNQH5pAVtmil5CuBtvB9IAL9rjPYwtqerC7CwcjbuycAfZ8DPKqLlAe+MpC+jRyyzi0wpAlsqdk2KcAR6OvUGAvvHu3PUD5kDcioAjgJtEUyBvpu5c3pY+ALwE6/uCVA36+yZtthYKHnqQV4BpgP9BFCb7spZXxGtqw8D+hXGfP2VifnQa92gA10gVAXdHm5CPQ9EegjwCLvtJoJ2EagXRVAm0FPOoMKpIWDP74M9E0UZ/wYdD/Q5BbUL1gXaWib3FGgfbpAtxAuGp/gDvkyns6QVmPHKC5WNrgFs8W5EvhLx+2YgxDmELaU5RCf+U8SEuYpXNKcEmhVska9MQi0aV+8p+Mk9awabcXKD+o17+lLgF8cH8ABt8gW8j4rW75pJRxZJrt62kCrorWq+DH9bYaX8nYCnKfGe28/pDJztG0GvtMxOyF6gRsViGXmbwlRZKdEE/C1jtvR9YS3bbqALwB2kO7P/2rnEsAtBLvVGNvbP5EmOisN56pnveFf6lhP1L9NdZ7l9PdGPG9r/6zc50sBT4A5hOxvIfi48pu3P4g8fRg4X8H1aZ+F+bWR7I4I9Oeke79yrV0jwJKKnffNG6vVIEtMxxWU3ZR2RqAHgCU6djmhYAH4UaPDdG/VflvQo4SKcXb/tnLALen0qqfMI7sczxZneAH4G7jK9LhFM2Afu3k2a9+IRsMw0OnnnnVywBYCJ9RAS0636tijkeGjhEtNk7Ybo2jYS5pXXndRZJG0VmVmZ1+XIsZXUGbcoPavc4sRX0kbCafEZidfIL2o2HGXc7Ldft66kQP+JsVJrR/Yru95wtFmhltBYsC7Ka7PjbynX/Rz1pUIietT51lvuAdtNb6/ydnC3RHJm5wlu5eUb3L36Zkm0mPJwtLq7TEH+i3l8xcNX/g0k54CRIBzwKZYtu7kQBwiXC68xwDeU56iY9F53U6Fuwh/QkBa6NxgsvXAV5ZcqO5WY4cJWR3CHw+Zct4yz+v7paT/pHS68f8XaJEAiPQPRf+56AShhi4LOtYV/a7LNzWRKr+Wol87gQ4ReVBEzojIniRJ+ghfWqr6Gqr8JpOvxD9T9C/Eb68HH22BagAAAABJRU5ErkJggg==','base64'));
  if(process.argv.includes('--source-only')) {console.log('Sources created: '+root);return;}
  const javaHome=process.env.JAVA_HOME;
  const java=javaHome?path.join(javaHome,'bin',process.platform==='win32'?'java.exe':'java'):'java';
  const javac=javaHome?path.join(javaHome,'bin',process.platform==='win32'?'javac.exe':'javac'):'javac';
  const v=spawnSync(javac,['-version'],{encoding:'utf8'});
  if(v.status!==0 || !/javac 21(?:\.|\s|$)/.test((v.stdout||'')+(v.stderr||''))) throw Error('JDK 21 required. Install JDK 21 and set JAVA_HOME or PATH, then run again.');
  const wrapper='gradle/wrapper/gradle-wrapper.jar';
  const expected='423cb469ccc0ecc31f0e4e1c309976198ccb734cdcbb7029d4bda0f18f57e8d9';
  const url='https://raw.githubusercontent.com/gradle/gradle/v9.2.1/gradle/wrapper/gradle-wrapper.jar';
  let jar;
  if(fs.existsSync(path.join(root,wrapper))) jar=fs.readFileSync(path.join(root,wrapper));
  else {
    console.log('Downloading official Gradle wrapper...');
    const r=await fetch(url,{signal:AbortSignal.timeout(60000)});
    if(!r.ok) throw Error('Gradle download HTTP '+r.status);
    jar=Buffer.from(await r.arrayBuffer());
  }
  if(crypto.createHash('sha256').update(jar).digest('hex')!==expected)throw Error('Gradle wrapper checksum mismatch');
  write(wrapper,jar);
  console.log('Building WaxCore. Gradle will download Minecraft and Fabric build dependencies.');
  const build=spawnSync(java,['-cp',wrapper,'org.gradle.wrapper.GradleWrapperMain','build','--no-daemon'],{cwd:root,stdio:'inherit'});
  if(build.status!==0)throw Error('Gradle build failed. Copy the error from the terminal.');
  const artifact=path.join(root,'build','libs','waxcore-fabric-1.21.11-1.0.0.jar');
  if(!fs.existsSync(artifact))throw Error('Expected compiled JAR not found');
  const destination=path.join(launcher,'assets','waxcore','waxcore-fabric-1.21.11-1.0.0.jar');
  fs.mkdirSync(path.dirname(destination),{recursive:true});
  if(fs.existsSync(destination)&&!fs.readFileSync(destination).equals(fs.readFileSync(artifact)))throw Error('Different JAR already exists in assets/waxcore; not overwriting.');
  fs.copyFileSync(artifact,destination);
  console.log('BUILD SUCCESS: '+destination);
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});